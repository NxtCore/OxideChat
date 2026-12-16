#!/usr/bin/env bash
# Gateway benchmark through OxideChat with cost recording, usage logging, budgets and rate limits
# switched on (bench/README.md). Needs PostgreSQL, curl, jq and an Omniference checkout.
#   RPS=300 DURATION=30 WARMUP=5 DELAY_MS=0 OMNIFERENCE_DIR=../omniference bench/gateway-bench.sh
set -euo pipefail
cd "$(dirname "$0")/.."

RPS=${RPS:-300}
DURATION=${DURATION:-30}
WARMUP=${WARMUP:-5}
DELAY_MS=${DELAY_MS:-0}
OMNIFERENCE_DIR=$(realpath "${OMNIFERENCE_DIR:-../omniference}")
OUT=${OUT:-target/gateway-bench}
DB=${BENCH_DB:-oxidechat_bench}
UPSTREAM=127.0.0.1:4010
OXIDE=127.0.0.1:4030
export PGHOST=${POSTGRES_HOST:-127.0.0.1} PGPORT=${POSTGRES_PORT:-5432} PGUSER=${POSTGRES_USER:-postgres} PGPASSWORD=${POSTGRES_PASSWORD:-postgres}

if (( ${#DB} > 63 )) || [[ ! $DB =~ ^[a-z0-9_]*bench[a-z0-9_]*$ ]]; then
	echo "Refusing to reset database \"$DB\": benchmark database names must contain \"bench\" and be at most 63 bytes" >&2
	exit 1
fi

cargo build --release
(cd "$OMNIFERENCE_DIR" && cargo build --release --example gateway_bench)
BIN="$OMNIFERENCE_DIR/target/release/examples/gateway_bench"
rm -rf "$OUT/oxidechat-data" && rm -f "$OUT"/{direct,oxidechat}-{false,true}.json "$OUT/cookies" "$OUT/oxidechat.log" "$OUT/results.md" && mkdir -p "$OUT/oxidechat-data"
JAR="$OUT/cookies"
PIDS=()
trap 'kill "${PIDS[@]}" 2>/dev/null; wait' EXIT

psql -d postgres -qc "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB"

wait_for() {
	for _ in $(seq 300); do curl -s -o /dev/null "$1" && return; sleep 0.1; done
	echo "no answer from $1" >&2 && exit 1
}

api() {
	local method=$1 path=$2
	shift 2
	curl -sS --fail-with-body -b "$JAR" -c "$JAR" -X "$method" -H 'content-type: application/json' "http://$OXIDE$path" "$@"
}

# CPU seconds used so far by one process (pid) or by every process whose name matches (pattern).
cpu_of() {
	local pids=$1
	[[ -n $2 ]] && pids=$(pgrep -d ' ' "$2" || true)
	if [[ -d /proc/self ]]; then
		for pid in $pids; do cat "/proc/$pid/stat" 2>/dev/null || true; done |
			awk -v hz="$(getconf CLK_TCK)" '{ sub(/.*\) /, ""); sum += $12 + $13 } END { printf "%.2f", sum / hz }'
	else
		for pid in $pids; do ps -o time= -p "$pid" || true; done | awk '
			{ t = $1; d = 0; if (index(t, "-")) { split(t, a, "-"); d = a[1]; t = a[2] } n = split(t, p, ":"); s = 0; for (i = 1; i <= n; i++) s = s * 60 + p[i]; sum += d * 86400 + s }
			END { printf "%.2f", sum }'
	fi
}
now() { echo "${EPOCHREALTIME:-$(date +%s)}"; }

load() {
	local label=$1 url=$2 model=$3 key=$4 stream=$5
	"$BIN" load --url "$url" --model "$model" --key "$key" --rps "$RPS" --duration "$DURATION" --warmup "$WARMUP" --stream "$stream" \
		--label "$label" --out "$OUT/$label-$stream.json" 2>/dev/null | tee -a "$OUT/results.md"
}

"$BIN" upstream --addr "$UPSTREAM" --delay-ms "$DELAY_MS" & PIDS+=($!)
wait_for "http://$UPSTREAM/v1/models"

POSTGRES_HOST=$PGHOST POSTGRES_PORT=$PGPORT POSTGRES_USER=$PGUSER POSTGRES_PASSWORD=$PGPASSWORD POSTGRES_DB=$DB \
	HOST=127.0.0.1 PORT=${OXIDE##*:} BASE_URL="http://$OXIDE" OXIDECHAT_DATA_DIR="$OUT/oxidechat-data" \
	ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef OIDC_ALLOW_PRIVATE_HOSTS=true \
	GATEWAY_PRE_AUTH_IP_LIMIT_PER_MINUTE=100000000 RUST_LOG=${RUST_LOG:-warn} \
	target/release/OxideChat >"$OUT/oxidechat.log" 2>&1 & PIDS+=($!)
OXIDE_PID=$!
wait_for "http://$OXIDE/health"

# Limits far above the load, so every request is metered by them and none is refused.
RULES='[{"route_class":"inference","metric":"requests","capacity":100000000,"refill_period_seconds":60},
	{"route_class":"inference","metric":"tokens","capacity":100000000000,"refill_period_seconds":60}]'

api POST /api/v1/auth/setup -d '{"email":"bench@example.com","username":"bench","password":"Bench-benchmark-1"}' >/dev/null
me=$(api GET /api/v1/users/@me | jq -r .id)
provider=$(api POST /api/v1/admin/providers -d "{\"kind\":\"OPENAI_COMPAT\",\"name\":\"Bench\",\"base_url\":\"http://$UPSTREAM\",\"api_key\":\"upstream-key\"}" | jq -r .id)
api POST "/api/v1/admin/providers/$provider/sync" | jq -e .success >/dev/null
model=$(api GET "/api/v1/admin/providers/$provider/models" | jq -c 'map(select(.model_id | endswith("bench-model"))) | first')
api PUT "/api/v1/admin/models/$(jq -r .id <<<"$model")/pricing" -d '{"pricing":{"input":1,"output":4}}' >/dev/null
team=$(api POST /api/v1/admin/teams -d "{\"name\":\"Bench\",\"description\":\"Gateway benchmark\",\"allow_all_models\":true,\"member_ids\":[\"$me\"]}" | jq -r .id)
api PUT "/api/v1/admin/gateway/teams/$team/limits" -d "{\"rules\":$RULES,\"max_concurrent_requests\":1024,\"reason\":\"benchmark\"}" >/dev/null
budget=$(api POST /api/v1/admin/budgets -d '{"name":"Bench team","amount":"1000000","kind":"pooled","interval":"monthly","reset_strategy":"calendar","on_exceed":"block"}' | jq -r .id)
api PUT "/api/v1/admin/budgets/$budget/assignments" -d "{\"targets\":[{\"kind\":\"team\",\"id\":\"$team\"}]}" >/dev/null
key=$(api POST /api/v1/developer/keys -d "{\"name\":\"bench\",\"team_id\":\"$team\",\"scopes\":[\"inference:read\",\"inference:write\"],\"max_concurrent_requests\":1024}")
key_id=$(jq -r .id <<<"$key")
api PUT "/api/v1/developer/keys/$key_id/limits" -d "{\"rules\":$RULES}" >/dev/null
api PUT "/api/v1/developer/keys/$key_id/budget" -d '{"amount":"1000000","interval":"daily","on_exceed":"block"}' >/dev/null

{
	echo "Target $RPS RPS for ${DURATION}s after ${WARMUP}s warm-up, upstream delay ${DELAY_MS} ms. Latency in ms from the moment each request was due."
	echo
	echo "| Setup | Reply | Target RPS | Achieved RPS | OK | Errors | p50 | p90 | p99 | p99.9 | max | First byte p50 |"
	echo "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"
} >"$OUT/results.md"
for stream in false true; do load direct "http://$UPSTREAM/v1/chat/completions" bench-model none "$stream"; done
# Resources from the first OxideChat request until its usage has caught up (PostgreSQL only when it runs as local processes).
cpu0=$(cpu_of "$OXIDE_PID" "") pg0=$(cpu_of "" '^postgres') t0=$(now)
(while kill -0 "$OXIDE_PID" 2>/dev/null; do ps -o rss= -p "$OXIDE_PID"; sleep 0.5; done >"$OUT/rss.txt") & PIDS+=($!)
for stream in false true; do load oxidechat "http://$OXIDE/openai/v1/chat/completions" "$(jq -r .model_id <<<"$model")" "$(jq -r .token <<<"$key")" "$stream"; done

count() { psql -d "$DB" -Atc "$1"; }
usage_sql="SELECT count(*) FROM usage_events WHERE api_key_id = '$key_id'"
logged_sql="SELECT count(*) FROM gateway_request_logs WHERE api_key_id = '$key_id' AND status = 'success'"
# Usage is written behind the responses; wait until it caught up, or until it stopped moving for 5 s.
sent=$(awk -v r="$RPS" -v d="$DURATION" -v w="$WARMUP" 'BEGIN { printf "%d", 2 * (int(w * r + 0.5) + int(d * r + 0.5)) }')
previous=-1 still=0 waited=0
while (( still < 5 )); do
	current=$(count "$usage_sql")
	(( current >= sent )) && break
	if [[ $current == "$previous" ]]; then still=$((still + 1)); else still=0; fi
	previous=$current
	sleep 1 && waited=$((waited + 1))
done
wall=$(awk -v a="$t0" -v b="$(now)" 'BEGIN { printf "%.1f", b - a }')
cpu=$(awk -v a="$cpu0" -v b="$(cpu_of "$OXIDE_PID" "")" 'BEGIN { printf "%.1f", b - a }')
pg=$(awk -v a="$pg0" -v b="$(cpu_of "" '^postgres')" 'BEGIN { printf "%.1f", b - a }')
{
	echo
	echo "Requests sent through OxideChat, warm-up included: $sent"
	awk -v cpu="$cpu" -v wall="$wall" 'NR == 1 { idle = $1 } $1 > peak { peak = $1 } END { printf "OxideChat: RSS %.1f MiB before the load, peak %.1f MiB; CPU %.1f s in %.1f s (%.2f cores on average)\n", idle / 1024, peak / 1024, cpu, wall, cpu / wall }' "$OUT/rss.txt"
	awk -v cpu="$pg" -v wall="$wall" 'BEGIN { if (cpu > 0) printf "PostgreSQL: CPU %.1f s (%.2f cores on average)\n", cpu, cpu / wall; else print "PostgreSQL: not a local process, CPU not measured" }'
	echo "Usage caught up ${waited}s after the load ended"
	psql -d "$DB" -Atc "SELECT 'Usage events: ' || count(*) || ', total cost ' || round(sum(cost_total)::numeric, 6) FROM usage_events WHERE api_key_id = '$key_id'"
	psql -d "$DB" -Atc "SELECT 'Request logs: ' || count(*) || ' (' || count(*) FILTER (WHERE status = 'success') || ' successful)' FROM gateway_request_logs WHERE api_key_id = '$key_id'"
	echo "Key budget spent: $(api GET "/api/v1/developer/keys/$key_id/budget" | jq -r .spent)"
} | tee -a "$OUT/results.md"
echo "Results: $OUT/results.md"

ok=$(jq -s 'map(.ok) | add' "$OUT"/oxidechat-{false,true}.json)
usage=$(count "$usage_sql")
logged=$(count "$logged_sql")
cost=$(count "SELECT COALESCE(sum(cost_total), 0) FROM usage_events WHERE api_key_id = '$key_id'")
spent=$(api GET "/api/v1/developer/keys/$key_id/budget" | jq -r .spent)
failed=0
(( usage == logged )) || { echo "Accounting mismatch: $usage usage events, $logged successful request logs" >&2; failed=1; }
(( usage >= ok )) || { echo "Accounting mismatch: $ok successful requests after warm-up, only $usage usage events" >&2; failed=1; }
awk -v a="$cost" -v b="$spent" 'BEGIN { exit (a == b) ? 0 : 1 }' || { echo "Accounting mismatch: usage cost $cost, key budget spent $spent" >&2; failed=1; }
exit "$failed"
