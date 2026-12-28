#!/usr/bin/env bash
# Gateway benchmark through OxideChat with cost recording, usage and request logs, budgets and rate
# limits switched on (bench/README.md). Needs PostgreSQL, curl, jq, Rust and git; the production
# profile also needs nginx and openssl and runs on Linux only.
#   RPS=300 DURATION=30 WARMUP=5 bench/gateway-bench.sh                     # gateway overhead
#   PROFILE=production RPS=1000 DURATION=30 WARMUP=5 bench/gateway-bench.sh # production-like
set -euo pipefail
cd "$(dirname "$0")/.."

PROFILE=${PROFILE:-overhead}
case $PROFILE in
overhead) defaults=(DELAY_MS=0 TOKENS=0 TOKEN_MS=0 SIZES_KB=0 FRESH_SHARE=0 TEAMS=1 USERS=1 KEYS=1 PREFILL_ROWS=0 CLIENTS=1) ;;
production) defaults=(DELAY_MS=500 TOKENS=150 TOKEN_MS=20 SIZES_KB=1,4,16,64 FRESH_SHARE=0.1 TEAMS=50 USERS=250 KEYS=500 PREFILL_ROWS=2000000 CLIENTS=${RPS:-300}) ;;
*) echo "PROFILE must be overhead or production" >&2 && exit 1 ;;
esac
for default in "${defaults[@]}"; do
	name=${default%%=*}
	[[ -n ${!name:-} ]] || export "$default"
done
RPS=${RPS:-300}
DURATION=${DURATION:-30}
# Which replies to run, each first straight to the upstream and then through OxideChat: json, stream or both.
STREAM_FLAGS=()
for reply in ${REPLIES:-json stream}; do
	case $reply in
	json) STREAM_FLAGS+=(false) ;;
	stream) STREAM_FLAGS+=(true) ;;
	*) echo "REPLIES must list json and/or stream" >&2 && exit 1 ;;
	esac
done
WARMUP=${WARMUP:-5}
OUT=$(mkdir -p "${OUT:-target/gateway-bench}" && realpath "${OUT:-target/gateway-bench}")
DB=${BENCH_DB:-oxidechat_bench}
UPSTREAM=127.0.0.1:4010
export PGHOST=${POSTGRES_HOST:-127.0.0.1} PGPORT=${POSTGRES_PORT:-5432} PGUSER=${POSTGRES_USER:-postgres} PGPASSWORD=${POSTGRES_PASSWORD:-postgres}

if (( ${#DB} > 63 )) || [[ ! $DB =~ ^[a-z0-9_]*bench[a-z0-9_]*$ ]]; then
	echo "Refusing to reset database \"$DB\": benchmark database names must contain \"bench\" and be at most 63 bytes" >&2
	exit 1
fi

# The load generator and fake upstream live in Omniference: use a checkout next to this one, else clone it.
if [[ -z ${OMNIFERENCE_DIR:-} && -d ../omniference ]]; then OMNIFERENCE_DIR=../omniference; fi
if [[ -z ${OMNIFERENCE_DIR:-} ]]; then
	OMNIFERENCE_DIR=$OUT/omniference
	[[ -d $OMNIFERENCE_DIR ]] || git clone --quiet https://github.com/Henrik-3/omniference "$OMNIFERENCE_DIR"
	git -C "$OMNIFERENCE_DIR" fetch --quiet origin "${OMNIFERENCE_REF:-main}" && git -C "$OMNIFERENCE_DIR" checkout --quiet FETCH_HEAD
fi
OMNIFERENCE_DIR=$(realpath "$OMNIFERENCE_DIR")

cargo build --release
(cd "$OMNIFERENCE_DIR" && cargo build --release --example gateway_bench)
BIN="$OMNIFERENCE_DIR/target/release/examples/gateway_bench"
rm -rf "$OUT"/{oxidechat-data,nginx,tls} && rm -f "$OUT"/{direct,oxidechat}-{false,true}.json "$OUT"/{cookies,keys.txt,*.log,results.md,rss.txt}
mkdir -p "$OUT/oxidechat-data"
JAR="$OUT/cookies"
PIDS=()
trap 'kill "${PIDS[@]}" 2>/dev/null; wait' EXIT
ulimit -n "$(ulimit -Hn)" 2>/dev/null || true

psql -d postgres -qc "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB"

wait_for() {
	for _ in $(seq 300); do curl -s -o /dev/null "$@" && return; sleep 0.1; done
	echo "no answer from $*" >&2 && exit 1
}

# CPU seconds used so far by the given processes, or by every process whose name matches (-n pattern).
cpu_of() {
	local pids=$*
	[[ ${1:-} == -n ]] && pids=$(pgrep -d ' ' "$2" || true)
	if [[ -d /proc/self ]]; then
		for pid in $pids; do cat "/proc/$pid/stat" 2>/dev/null || true; done |
			awk -v hz="$(getconf CLK_TCK)" '{ sub(/.*\) /, ""); sum += $12 + $13 } END { printf "%.2f", sum / hz }'
	else
		for pid in $pids; do ps -o time= -p "$pid" || true; done | awk '
			{ t = $1; d = 0; if (index(t, "-")) { split(t, a, "-"); d = a[1]; t = a[2] } n = split(t, p, ":"); s = 0; for (i = 1; i <= n; i++) s = s * 60 + p[i]; sum += d * 86400 + s }
			END { printf "%.2f", sum }'
	fi
}
# CPU seconds every core of the machine spent busy so far (Linux only).
machine_busy() { [[ -r /proc/stat ]] && awk -v hz="$(getconf CLK_TCK)" '/^cpu / { printf "%.2f", ($2 + $3 + $4 + $7 + $8 + $9) / hz }' /proc/stat || echo 0; }
now() { echo "${EPOCHREALTIME:-$(date +%s)}"; }
with_workers() { echo "$1 $(pgrep -d ' ' -P "$1" || true)"; }
nginx_pids() { [[ $PROFILE == production ]] && with_workers "$1" || true; }
# Wall clock and CPU seconds so far: whole machine, OxideChat, PostgreSQL, the deployment's nginx, the outside TLS proxies, the fake upstream.
snapshot() {
	echo "$(now) $(machine_busy) $(cpu_of "$OXIDE_PID") $(cpu_of -n '^postgres') $(cpu_of $(nginx_pids "${APP_NGINX:-}")) $(cpu_of $(nginx_pids "${EDGE_NGINX:-}")) $(cpu_of "$UPSTREAM_PID")"
}

LOAD_ARGS=(--rps "$RPS" --duration "$DURATION" --warmup "$WARMUP" --clients "$CLIENTS" --fresh-share "$FRESH_SHARE" --sizes-kb "$SIZES_KB" --timeout 60)
"$BIN" upstream --addr "$UPSTREAM" --delay-ms "$DELAY_MS" --tokens "$TOKENS" --token-ms "$TOKEN_MS" & PIDS+=($!)
UPSTREAM_PID=$!
wait_for "http://$UPSTREAM/v1/models"

if [[ $PROFILE == production ]]; then
	# A bench-only CA signs one certificate for 127.0.0.1; only the processes started here trust it.
	mkdir -p "$OUT/tls" "$OUT/nginx"/{body,proxy,edge-body,edge-proxy}
	openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj /CN=bench-ca \
		-addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign -keyout "$OUT/tls/ca.key" -out "$OUT/tls/ca.pem" 2>/dev/null
	openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj /CN=127.0.0.1 -keyout "$OUT/tls/server.key" -out "$OUT/tls/server.csr" 2>/dev/null
	openssl x509 -req -in "$OUT/tls/server.csr" -CA "$OUT/tls/ca.pem" -CAkey "$OUT/tls/ca.key" -CAcreateserial -days 2 -out "$OUT/tls/server.pem" \
		-extfile <(printf 'subjectAltName=IP:127.0.0.1,DNS:localhost\nextendedKeyUsage=serverAuth\n') 2>/dev/null
	cat /etc/ssl/certs/ca-certificates.crt "$OUT/tls/ca.pem" >"$OUT/tls/bundle.pem"
	LOAD_ARGS+=(--ca "$OUT/tls/ca.pem")

	# The image's own nginx.conf, unchanged but for file paths, trusting the TLS proxy in front like TRUSTED_PROXIES=127.0.0.1.
	echo "set_real_ip_from 127.0.0.1;" >"$OUT/nginx/real_ip.conf"
	sed -e "s|pid /tmp/nginx.pid;|pid $OUT/nginx/app.pid;|" -e "s|/tmp/nginx/real_ip|$OUT/nginx/real_ip|" -e "s|/app/.output/nginx.conf|$PWD/frontend/nginx.conf|" \
		-e "s|^http {|http {\n    client_body_temp_path $OUT/nginx/body;\n    proxy_temp_path $OUT/nginx/proxy;|" nginx.conf >"$OUT/nginx/app.conf"
	sed "s|@OUT@|$OUT|g" bench/nginx-edge.conf >"$OUT/nginx/edge.conf"
	nginx -c "$OUT/nginx/app.conf" -e stderr -g "daemon off; user $(id -un) $(id -gn);" >"$OUT/nginx-access.log" 2>"$OUT/nginx.log" & PIDS+=($!)
	APP_NGINX=$!
	nginx -c "$OUT/nginx/edge.conf" -e stderr -g "daemon off; user $(id -un) $(id -gn);" 2>"$OUT/nginx-edge.log" & PIDS+=($!)
	EDGE_NGINX=$!
	OXIDE=127.0.0.1:3001
	PROVIDER_URL=https://127.0.0.1:4011
	GATEWAY_URL=https://127.0.0.1:8443/openai/v1/chat/completions
	OXIDE_ENV=(TRUST_PROXY=true SSL_CERT_FILE="$OUT/tls/bundle.pem")
	wait_for --cacert "$OUT/tls/ca.pem" "$PROVIDER_URL/v1/models"
else
	OXIDE=127.0.0.1:4030
	PROVIDER_URL=http://$UPSTREAM
	GATEWAY_URL=http://$OXIDE/openai/v1/chat/completions
	# Every request comes from one address here, so the per-IP pre-authentication limit is raised; the limiter still runs.
	OXIDE_ENV=(GATEWAY_PRE_AUTH_IP_LIMIT_PER_MINUTE=100000000)
fi

env "${OXIDE_ENV[@]}" POSTGRES_HOST="$PGHOST" POSTGRES_PORT="$PGPORT" POSTGRES_USER="$PGUSER" POSTGRES_PASSWORD="$PGPASSWORD" POSTGRES_DB="$DB" \
	HOST=127.0.0.1 PORT="${OXIDE##*:}" BASE_URL="http://$OXIDE" OXIDECHAT_DATA_DIR="$OUT/oxidechat-data" \
	ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef OIDC_ALLOW_PRIVATE_HOSTS=true RUST_LOG="${RUST_LOG:-warn}" \
	target/release/OxideChat >"$OUT/oxidechat.log" 2>&1 & PIDS+=($!)
OXIDE_PID=$!
wait_for "http://$OXIDE/health"
[[ $PROFILE == production ]] && wait_for --cacert "$OUT/tls/ca.pem" "https://127.0.0.1:8443/health"

api() {
	local method=$1 path=$2
	shift 2
	curl -sS --fail-with-body -b "$JAR" -c "$JAR" -X "$method" -H 'content-type: application/json' "http://$OXIDE$path" "$@"
}
# api as bench user $1, signed in with its own cookie jar from an address of its own (the per-IP sign-in limit
# would otherwise refuse the setup; only honoured with TRUST_PROXY=true, and the overhead profile has one user).
as_user() { local JAR=$OUT/cookies-user-$1 u=$1; shift; api "$@" -H "X-Forwarded-For: 10.9.$((u / 256)).$((u % 256))"; }
count() { psql -d "$DB" -Atc "$1"; }

# Limits far above the load, so every request is metered by them and none is refused.
RULES='[{"route_class":"inference","metric":"requests","capacity":100000000,"refill_period_seconds":60},
	{"route_class":"inference","metric":"tokens","capacity":100000000000,"refill_period_seconds":60}]'

api POST /api/v1/auth/setup -d '{"email":"bench@example.com","username":"bench","password":"Bench-benchmark-1"}' >/dev/null
me=$(api GET /api/v1/users/@me | jq -r .id)
provider=$(api POST /api/v1/admin/providers -d "{\"kind\":\"OPENAI_COMPAT\",\"name\":\"Bench\",\"base_url\":\"$PROVIDER_URL\",\"api_key\":\"upstream-key\"}" | jq -r .id)
api POST "/api/v1/admin/providers/$provider/sync" | jq -e .success >/dev/null
model=$(api GET "/api/v1/admin/providers/$provider/models" | jq -c 'map(select(.model_id | endswith("bench-model"))) | first')
api PUT "/api/v1/admin/models/$(jq -r .id <<<"$model")/pricing" -d '{"pricing":{"input":1,"output":4}}' >/dev/null

# TEAMS teams, each with a pooled monthly budget, rate rules and a concurrency cap; USERS users spread over them,
# one team each; KEYS keys spread over the users, each pinned to its owner's team with its own rate rules,
# concurrency cap and daily budget. Every limit is evaluated and none refuses.
teams=()
for i in $(seq "$TEAMS"); do
	team=$(api POST /api/v1/admin/teams -d "{\"name\":\"Bench $i\",\"description\":\"Gateway benchmark\",\"allow_all_models\":true,\"member_ids\":[]}" | jq -r .id)
	api PUT "/api/v1/admin/gateway/teams/$team/limits" -d "{\"rules\":$RULES,\"max_concurrent_requests\":100000,\"reason\":\"benchmark\"}" >/dev/null
	budget=$(api POST /api/v1/admin/budgets -d "{\"name\":\"Bench team $i\",\"amount\":\"1000000\",\"kind\":\"pooled\",\"interval\":\"monthly\",\"reset_strategy\":\"calendar\",\"on_exceed\":\"block\"}" | jq -r .id)
	api PUT "/api/v1/admin/budgets/$budget/assignments" -d "{\"targets\":[{\"kind\":\"team\",\"id\":\"$team\"}]}" >/dev/null
	teams+=("$team")
done
for u in $(seq 0 $((USERS - 1))); do
	api POST /api/v1/admin/users -d "{\"email\":\"user$u@example.com\",\"username\":\"user$u\",\"password\":\"Bench-benchmark-1\",\"roles\":[\"user\"],\"team_ids\":[\"${teams[u % TEAMS]}\"]}" >/dev/null
	as_user "$u" POST /api/v1/auth/login -d "{\"email\":\"user$u@example.com\",\"password\":\"Bench-benchmark-1\"}" >/dev/null
done
key_ids=()
for i in $(seq 0 $((KEYS - 1))); do
	u=$((i % USERS))
	key=$(as_user "$u" POST /api/v1/developer/keys -d "{\"name\":\"bench $i\",\"team_id\":\"${teams[u % TEAMS]}\",\"scopes\":[\"inference:read\",\"inference:write\"],\"max_concurrent_requests\":100000}")
	key_ids+=("$(jq -r .id <<<"$key")")
	jq -r .token <<<"$key" >>"$OUT/keys.txt"
	as_user "$u" PUT "/api/v1/developer/keys/${key_ids[i]}/limits" -d "{\"rules\":$RULES}" >/dev/null
	as_user "$u" PUT "/api/v1/developer/keys/${key_ids[i]}/budget" -d '{"amount":"1000000","interval":"daily","on_exceed":"block"}' >/dev/null
done

# History a deployment already holds: usage events and request logs of the last 30 days, spread over the keys.
if (( PREFILL_ROWS > 0 )); then
	for table in usage_events gateway_request_logs; do
		case $table in
		usage_events) columns="user_id, team_id, api_key_id, model_id, provider_id, request_type, input_tokens, output_tokens, cost_total, created_at"
			values="k.user_id, k.team_id, k.id, '$(jq -r .id <<<"$model")', '$provider', 'gateway.chat', 2000, 150, 0.0026" ;;
		gateway_request_logs) columns="request_id, user_id, team_id, api_key_id, model_id, public_model_id, provider, request_type, status, streaming, latency_ms, input_tokens, output_tokens, cost_total, created_at"
			values="gen_random_uuid(), k.user_id, k.team_id, k.id, '$(jq -r .id <<<"$model")', '$(jq -r .model_id <<<"$model")', 'Bench', 'gateway.chat', 'success', true, 3500, 2000, 150, 0.0026" ;;
		esac
		psql -d "$DB" -qc "WITH k AS (SELECT id, user_id, team_id, row_number() OVER (ORDER BY id) - 1 AS n FROM gateway_api_keys)
			INSERT INTO $table ($columns) SELECT $values, now() - interval '1 minute' - random() * interval '30 days'
			FROM generate_series(0, $PREFILL_ROWS - 1) g JOIN k ON k.n = g % $KEYS"
	done
	psql -d "$DB" -qc "VACUUM ANALYZE usage_events" -c "VACUUM ANALYZE gateway_request_logs" -c "VACUUM ANALYZE usage_spend_buckets"
fi

{
	echo "Profile $PROFILE: $RPS RPS for ${DURATION}s after ${WARMUP}s warm-up from $CLIENTS clients ($FRESH_SHARE of them on new connections) with $KEYS keys of $USERS users in $TEAMS teams,"
	echo "request bodies of $SIZES_KB KiB, upstream first event after $DELAY_MS ms then $TOKENS tokens $TOKEN_MS ms apart, $PREFILL_ROWS usage events and request logs already stored."
	echo "Latency in ms from the moment each request was due."
	echo
	echo "| Setup | Reply | Target RPS | Achieved RPS | OK | Errors | p50 | p90 | p99 | p99.9 | max | First byte p50 |"
	echo "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"
} >"$OUT/results.md"

load() {
	local label=$1 url=$2 model=$3 stream=$4 before
	before=$(snapshot)
	"$BIN" load --url "$url" --model "$model" --keys-file "$OUT/keys.txt" --stream "$stream" "${LOAD_ARGS[@]}" \
		--label "$label" --out "$OUT/$label-$stream.json" 2>"$OUT/load-$label-$stream.log" | tee -a "$OUT/results.md"
	echo "$label $stream $before $(snapshot)" >>"$OUT/phases.txt"
}
for stream in "${STREAM_FLAGS[@]}"; do load direct "$PROVIDER_URL/v1/chat/completions" bench-model "$stream"; done

# Accounting is checked on the requests from here on, and on the spend of a few keys before and after.
sample_keys=("${key_ids[@]:0:3}")
spent_before=()
for i in "${!sample_keys[@]}"; do spent_before+=("$(as_user $((i % USERS)) GET "/api/v1/developer/keys/${sample_keys[i]}/budget" | jq -r .spent)"); done
started=$(count "SELECT now()")
# PG_STATS=1 resets pg_stat_statements (installed in the postgres database) here and reports the top statements at the end.
[[ ${PG_STATS:-0} == 1 ]] && psql -d postgres -qAtc "SELECT pg_stat_statements_reset()" >/dev/null
# Resources from the first OxideChat request until its usage has caught up (PostgreSQL only when it runs as local processes).
cpu0=$(cpu_of "$OXIDE_PID") pg0=$(cpu_of -n '^postgres') app0=$(cpu_of $(nginx_pids "${APP_NGINX:-}")) edge0=$(cpu_of $(nginx_pids "${EDGE_NGINX:-}")) up0=$(cpu_of "$UPSTREAM_PID") box0=$(machine_busy) t0=$(now)
(while kill -0 "$OXIDE_PID" 2>/dev/null; do ps -o rss= -p "$OXIDE_PID"; sleep 0.5; done >"$OUT/rss.txt") & PIDS+=($!)
for stream in "${STREAM_FLAGS[@]}"; do load oxidechat "$GATEWAY_URL" "$(jq -r .model_id <<<"$model")" "$stream"; done

usage_sql="SELECT count(*) FROM usage_events WHERE created_at >= '$started'"
logged_sql="SELECT count(*) FROM gateway_request_logs WHERE created_at >= '$started' AND status = 'success'"
# Usage is written behind the responses; wait until it caught up, or until it stopped moving for 5 s.
sent=$(awk -v n="${#STREAM_FLAGS[@]}" -v r="$RPS" -v d="$DURATION" -v w="$WARMUP" 'BEGIN { printf "%d", n * (int(w * r + 0.5) + int(d * r + 0.5)) }')
previous=-1 still=0 waited=0
while (( still < 5 )); do
	current=$(count "$usage_sql")
	(( current >= sent )) && break
	if [[ $current == "$previous" ]]; then still=$((still + 1)); else still=0; fi
	previous=$current
	sleep 1 && waited=$((waited + 1))
done
wall=$(awk -v a="$t0" -v b="$(now)" 'BEGIN { printf "%.1f", b - a }')
cores() { awk -v a="$1" -v b="$2" -v wall="$wall" 'BEGIN { printf "CPU %.1f s (%.2f cores on average)", b - a, (b - a) / wall }'; }
{
	echo
	echo "Requests sent through OxideChat, warm-up included: $sent"
	awk -v wall="$wall" 'NR == 1 { idle = $1 } $1 > peak { peak = $1 } END { printf "OxideChat: RSS %.1f MiB before the load, peak %.1f MiB; ", idle / 1024, peak / 1024 }' "$OUT/rss.txt"
	echo "$(cores "$cpu0" "$(cpu_of "$OXIDE_PID")") in ${wall} s"
	pg1=$(cpu_of -n '^postgres')
	if [[ $pg1 != 0.00 ]]; then echo "PostgreSQL: $(cores "$pg0" "$pg1")"; else echo "PostgreSQL: not a local process, CPU not measured"; fi
	if [[ $PROFILE == production ]]; then
		echo "nginx of the deployment (nginx.conf): $(cores "$app0" "$(cpu_of $(nginx_pids "$APP_NGINX"))")"
		echo "Outside the deployment (TLS proxy in front and the provider's TLS front, nginx-edge.conf): $(cores "$edge0" "$(cpu_of $(nginx_pids "$EDGE_NGINX"))")"
	fi
	echo "Fake upstream: $(cores "$up0" "$(cpu_of "$UPSTREAM_PID")")"
	box1=$(machine_busy)
	[[ $box1 != 0 ]] && echo "Whole machine ($(getconf _NPROCESSORS_ONLN) cores): $(cores "$box0" "$box1"); the rest of it is mostly the load generator"
	echo
	echo "CPU in cores on average while each run's load was sent (warm-up included); the machine has $(getconf _NPROCESSORS_ONLN) cores, and what the others leave of it is mostly the load generator:"
	echo
	echo "| Setup | Reply | Seconds | Whole machine | OxideChat | PostgreSQL | nginx of the deployment | TLS proxies outside | Fake upstream |"
	echo "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"
	awk '{ wall = $10 - $3; printf "| %s | %s | %.1f |", $1, ($2 == "true" ? "stream" : "json"), wall
		for (i = 4; i <= 9; i++) { d = $(i + 7) - $i; printf (d > 0 || i == 4 || i == 5 ? " %.2f |" : " – |"), d / wall }
		print "" }' "$OUT/phases.txt"
	echo
	echo "Usage caught up ${waited}s after the load ended"
	count "SELECT 'Usage events: ' || count(*) || ', total cost ' || round(COALESCE(sum(cost_total), 0)::numeric, 6) FROM usage_events WHERE created_at >= '$started'"
	count "SELECT 'Request logs: ' || count(*) || ' (' || count(*) FILTER (WHERE status = 'success') || ' successful)' FROM gateway_request_logs WHERE created_at >= '$started'"
	if [[ ${PG_STATS:-0} == 1 ]]; then
		echo
		echo "| Calls | Total s | Mean ms | Max ms | Statement |"
		echo "| --- | --- | --- | --- | --- |"
		psql -d postgres -qAt -F ' | ' -c "SELECT '| ' || calls, round(total_exec_time::numeric / 1000, 2), round(mean_exec_time::numeric, 3), round(max_exec_time::numeric, 1),
			left(regexp_replace(query, '\s+', ' ', 'g'), 90) || ' |' FROM pg_stat_statements s JOIN pg_database d ON d.oid = s.dbid
			WHERE d.datname = '$DB' ORDER BY total_exec_time DESC LIMIT 10"
	fi
} | tee -a "$OUT/results.md"
echo "Results: $OUT/results.md"

ok=$(jq -s 'map(.ok) | add' "$OUT"/oxidechat-*.json)
usage=$(count "$usage_sql")
logged=$(count "$logged_sql")
failed=0
(( usage == logged )) || { echo "Accounting mismatch: $usage usage events, $logged successful request logs" >&2; failed=1; }
(( usage >= ok )) || { echo "Accounting mismatch: $ok successful requests after warm-up, only $usage usage events" >&2; failed=1; }
for i in "${!sample_keys[@]}"; do
	key_id=${sample_keys[i]}
	cost=$(count "SELECT COALESCE(sum(cost_total), 0) FROM usage_events WHERE api_key_id = '$key_id' AND created_at >= '$started'")
	spent=$(as_user $((i % USERS)) GET "/api/v1/developer/keys/$key_id/budget" | jq -r .spent)
	awk -v before="${spent_before[i]}" -v after="$spent" -v cost="$cost" 'BEGIN { d = after - before - cost; exit (d < 0.0000005 && d > -0.0000005) ? 0 : 1 }' ||
		{ echo "Accounting mismatch: key $key_id spent ${spent_before[i]} before and $spent after, but its usage since then cost $cost" >&2; failed=1; }
done
exit "$failed"
