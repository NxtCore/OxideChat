# Gateway benchmark with accounting switched on

This benchmark measures OxideChat's OpenAI-compatible gateway with every accounting feature on: cost recording, usage logging, request logging, budget reservation and rate limiting. The same tool measures Omniference alone. See [Omniference's gateway benchmark](https://github.com/Henrik-3/omniference/blob/main/docs/gateway-benchmark.md) for the load generator, the fake upstream and the engine's own numbers.

## Running it

Requirements: PostgreSQL, `curl`, `jq`, Rust, and an Omniference checkout that has `examples/gateway_bench.rs`.

```bash
RPS=300 DURATION=30 WARMUP=5 OMNIFERENCE_DIR=../omniference bench/gateway-bench.sh
```

`POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_USER` and `POSTGRES_PASSWORD` select the server (default `127.0.0.1:5432`, user and password `postgres`). The script drops and recreates the database `BENCH_DB` (default `oxidechat_bench`) and refuses any name without `bench` in it. `cargo build --release` needs the `DATABASE_URL` that you use for development. Results go to `target/gateway-bench/` (`OUT`).

## What the script sets up

1. It starts the fake upstream on port 4010 and a release build of OxideChat on port 4030. OxideChat's settings are the defaults, with these exceptions:
   - The per-IP pre-authentication limit (`GATEWAY_PRE_AUTH_IP_LIMIT_PER_MINUTE`) is raised to 100,000,000, because every request comes from one address. The limiter still runs.
   - `OIDC_ALLOW_PRIVATE_HOSTS=true` is set for the loopback provider.
2. It seeds through the REST API, like an admin would:
   - an admin user, an `OPENAI_COMPAT` provider for the fake upstream (synced), and a price of USD 1 per 1M input and USD 4 per 1M output tokens for its model
   - a team with every model, a pooled monthly team budget of USD 1,000,000 (block on exceed), and team rate rules: requests and tokens per 60 s, with a concurrency cap of 1024
   - an API key in that team with its own rate rules, a concurrency cap of 1024 and a daily key budget of USD 1,000,000 (block on exceed)

   The limits are far above the load, so every request is metered and reserved against them, and none is refused.
3. It runs the load generator at a fixed rate against the upstream directly (the floor) and against `/openai/v1/chat/completions`, with JSON and with streamed replies.
4. It waits until every request sent has its usage event (or until the count stops moving for 5 s), reports how long that took after the load ended and how much memory (peak RSS, sampled every 0.5 s) and CPU OxideChat and PostgreSQL used from the first OxideChat request until then (PostgreSQL only when it runs as local processes, not in Docker on macOS), then reads back the usage events, request logs and the key budget's `spent` and compares them with the number of requests sent. It waits for OxideChat to exit, so a run started right after cannot receive the previous run's late writes.

Every gateway request goes through the production path: key authentication and the gateway cache, model access, budget reservation (`BudgetLedger`, which evaluates the key and team budgets), limiter admission, Omniference with `OxideCostSink`, one `usage_events` row and one `gateway_request_logs` row per request, and the reconciliation of the reservation.

## Machine

The machine is one cloud VM with 4 vCPUs (Intel Xeon @ 2.30 GHz) and 15 GB RAM, running Linux 6.18, PostgreSQL 16 and Rust 1.97 (release build). The load generator, fake upstream, OxideChat and PostgreSQL share the 4 vCPUs. Each table comes from one run on a fresh database.

## Results

Latency is in milliseconds, measured from the moment each request was due (open loop; see Omniference's method). The JSON run goes first, then the streamed run on the same database.

### Before (baseline on 4 vCPU Xeon VM, Linux 6.18, PostgreSQL 16)

#### 100 requests per second (before)

| Setup | Reply | Target RPS | Achieved RPS | OK | Errors | p50 | p90 | p99 | p99.9 | max | First byte p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct | json | 100 | 100.0 | 3000 | 0 | 1.90 | 2.34 | 2.66 | 3.48 | 5.40 | 1.90 |
| direct | stream | 100 | 100.0 | 3000 | 0 | 1.12 | 1.54 | 2.03 | 3.57 | 5.42 | 1.10 |
| oxidechat | json | 100 | 100.0 | 3000 | 0 | 4.68 | 5.95 | 7.85 | 10.24 | 12.35 | 4.68 |
| oxidechat | stream | 100 | 100.0 | 3000 | 0 | 9.45 | 11.96 | 15.66 | 20.03 | 23.28 | 9.22 |

OxideChat received 7,000 requests, warm-up included. It recorded 7,000 usage events and 7,000 successful request logs. The key budget's `spent` was USD 0.616, which equals 7,000 × USD 0.000088 and matches the summed usage events.

#### 300 requests per second (before)

| Setup | Reply | Target RPS | Achieved RPS | OK | Errors | p50 | p90 | p99 | p99.9 | max | First byte p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct | json | 300 | 300.0 | 9000 | 0 | 1.28 | 1.89 | 2.29 | 3.54 | 9.84 | 1.28 |
| direct | stream | 300 | 300.0 | 9000 | 0 | 1.42 | 2.02 | 2.43 | 3.58 | 5.59 | 1.40 |
| oxidechat | json | 300 | 256.1 | 9000 | 0 | 489.48 | 4348.38 | 5906.88 | 6280.06 | 6410.23 | 489.47 |
| oxidechat | stream | 300 | 110.7 | 5972 | 3028 | 16026.78 | 28613.64 | 29945.84 | 30050.00 | 30082.08 | 15982.31 |

OxideChat could not sustain 300 requests per second. The 3,028 errors were HTTP 500s: requests waited 10 s for a database connection from the pool of 50 (`pool timed out while waiting for an open connection`). OxideChat received 21,000 requests, warm-up included. It recorded 18,019 usage events and 19,460 request logs, 18,019 of them successful. The key budget's `spent` matched the usage events.

### Before vs. after (Apple M4, 10 cores, 32 GB RAM, PostgreSQL 16 in Docker, Rust 1.100)

Paired before/after runs on the same machine, after adding the hourly `usage_spend_buckets` rollup table + statement triggers + covering `INCLUDE (cost_total)` indexes, `BudgetLedger` cached spend & $O(1)$ settled tracking, lock-free single-flight `GatewayCache` with pre-computed model pricing, and coalesced single-transaction batch writes in `OxideCostQueue`.

#### 100 requests per second (before vs. after)

| Setup | Reply | Target RPS | Achieved RPS | OK | Errors | p50 | p90 | p99 | p99.9 | max | First byte p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct (before) | json | 100 | 100.0 | 3000 | 0 | 2.17 | 2.73 | 3.00 | 3.65 | 14.75 | 2.16 |
| direct (before) | stream | 100 | 100.0 | 3000 | 0 | 2.54 | 3.08 | 3.32 | 3.46 | 3.86 | 2.52 |
| oxidechat (before) | json | 100 | 100.0 | 3000 | 0 | 6.25 | 7.81 | 9.43 | 12.49 | 16.93 | 6.25 |
| oxidechat (before) | stream | 100 | 100.0 | 3000 | 0 | 13.03 | 15.44 | 25.83 | 67.58 | 80.27 | 12.93 |
| direct (after) | json | 100 | 100.0 | 3000 | 0 | 2.30 | 2.90 | 3.15 | 3.28 | 3.33 | 2.29 |
| direct (after) | stream | 100 | 100.0 | 3000 | 0 | 2.46 | 3.02 | 3.32 | 3.74 | 7.93 | 2.43 |
| oxidechat (after) | json | 100 | 100.0 | 3000 | 0 | 2.29 | 2.98 | 3.51 | 8.27 | 12.53 | 2.29 |
| oxidechat (after) | stream | 100 | 100.0 | 3000 | 0 | 2.51 | 3.17 | 3.68 | 9.39 | 12.66 | 2.36 |

7,000/7,000 usage events, 7,000/7,000 successful request logs, exact key budget spent `0.616000`.

#### 300 requests per second (before vs. after)

| Setup | Reply | Target RPS | Achieved RPS | OK | Errors | p50 | p90 | p99 | p99.9 | max | First byte p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct (before) | json | 300 | 300.0 | 9000 | 0 | 1.51 | 2.23 | 2.84 | 28.84 | 35.64 | 1.51 |
| direct (before) | stream | 300 | 300.0 | 9000 | 0 | 1.47 | 2.12 | 2.50 | 3.33 | 11.34 | 1.45 |
| oxidechat (before) | json | 300 | 267.7 | 9000 | 0 | 178.82 | 3087.50 | 4901.37 | 5151.62 | 5207.25 | 178.82 |
| oxidechat (before) | stream | 300 | 128.6 | 6929 | 2071 | 18688.15 | 25929.71 | 27857.18 | 28217.40 | 28337.89 | 18688.05 |
| direct (after) | json | 300 | 300.0 | 9000 | 0 | 1.54 | 2.18 | 2.53 | 2.98 | 9.78 | 1.54 |
| direct (after) | stream | 300 | 300.0 | 9000 | 0 | 1.48 | 2.12 | 2.49 | 2.79 | 5.33 | 1.46 |
| oxidechat (after) | json | 300 | 300.0 | 9000 | 0 | 2.05 | 2.76 | 3.36 | 5.02 | 10.94 | 2.05 |
| oxidechat (after) | stream | 300 | 300.0 | 9000 | 0 | 2.24 | 2.96 | 3.63 | 4.77 | 8.10 | 2.12 |

21,000/21,000 usage events, 21,000/21,000 successful request logs, exact key budget spent `1.848000`.

#### 1000 requests per second (after)

| Setup | Reply | Target RPS | Achieved RPS | OK | Errors | p50 | p90 | p99 | p99.9 | max | First byte p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct | json | 1000 | 1000.0 | 30000 | 0 | 1.55 | 2.11 | 2.25 | 2.80 | 6.52 | 1.55 |
| direct | stream | 1000 | 1000.0 | 30000 | 0 | 1.65 | 2.11 | 2.36 | 2.69 | 10.63 | 1.62 |
| oxidechat | json | 1000 | 1000.0 | 30000 | 0 | 1.78 | 2.46 | 2.81 | 4.36 | 11.49 | 1.78 |
| oxidechat | stream | 1000 | 1000.0 | 30000 | 0 | 1.84 | 2.70 | 3.06 | 4.18 | 11.97 | 1.69 |

70,000/70,000 usage events, 70,000/70,000 successful request logs, exact key budget spent `6.160000` (+0.19–0.23 ms p50 and +0.56–0.70 ms p99 over the direct upstream floor).

## How far it scales (4 vCPU Xeon VM)

One run per rate, 15 s after 3 s of warm-up, on the 4-vCPU cloud VM described under Machine (load generator, upstream, OxideChat and PostgreSQL 16 share the 4 vCPUs). Each run starts on a fresh database. Latency in ms; resources from the first OxideChat request until its usage was stored.

| Target RPS | direct json p50 / p99 | oxidechat json p50 / p99 | oxidechat stream p50 / p99 | Usage stored | OxideChat RSS idle → peak | OxideChat CPU | PostgreSQL CPU |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1,000 | 1.23 / 2.45 | 2.15 / 4.00 | 2.19 / 4.11 | with the load | 125 → 141 MiB | 0.77 cores | 0.25 cores |
| 2,000 | 1.59 / 2.87 | 1.72 / 4.02 | 2.07 / 5.50 | with the load | 128 → 147 MiB | 1.09 cores | 0.31 cores |
| 3,000 | 1.48 / 2.53 | 2.16 / 6.69 | 2.36 / 8.01 | with the load | 116 → 198 MiB | 1.39 cores | 0.39 cores |
| 4,000 | 1.30 / 2.78 | 2.75 / 9.80 | 5.67 / 18.37 | with the load | 117 → 262 MiB | 1.64 cores | 0.50 cores |
| 6,000 | 1.47 / 3.60 | 4.60 / 14.28 | 14.96 / 71.09 | 7 s after | 119 → 348 MiB | 1.58 cores | 0.52 cores |

Up to 4,000 RPS every request had its usage event, request log and budget spend stored as the load ended, with no errors. At 6,000 RPS the VM runs out of CPU: the four processes need more than its 4 vCPUs, the key's concurrency cap of 1,024 refused 689 requests during warm-up, streamed p99 reached 71 ms and the usage writes finished 7 s after the load. The accounting still matched exactly. On this VM the sustained rate with full accounting is about 4,000 RPS, set by CPU, not by OxideChat's design; a separate database host and load generator would move it.

### The usage writes waited 40 ms per batch (fixed)

With sqlx 0.9.0 the same VM stored only about 1,200 to 1,400 usage rows a second, so above roughly 1,300 RPS the usage, request logs and stored spend fell behind (21 s after a 2,000 RPS run, 85 s after 4,000) while the backlog grew in memory (peak RSS 270 MiB at 2,000 RPS). Timing the batch writer showed each 128-row batch took about 105 ms: about 50 ms for each of its two inserts, which PostgreSQL itself ran in about 7 ms, while a 62-row batch took 4.5 ms. sqlx 0.9.0 left Nagle's algorithm on for its PostgreSQL connections, so a query larger than the socket's send buffer went out in two writes and the second waited for PostgreSQL's delayed ACK, about 40 ms. sqlx 0.9.1 sets `TCP_NODELAY` ([launchbadge/sqlx#4336](https://github.com/launchbadge/sqlx/pull/4336)), and OxideChat now uses it. Every other large query (long chat messages, knowledge vectors) had the same stall.

## Where the time went (before vs. after)

`pg_stat_statements` during the **300 RPS baseline** (M4):

| Calls | Total | Mean | Max | Statement |
| --- | --- | --- | --- | --- |
| 19,532 | 3,439.1 s | 176.1 ms | 942.0 ms | Budget spend (`Budget::spent_by_assignment`) |
| 6,249 | 7.40 s | 1.18 ms | 171.1 ms | `INSERT INTO gateway_request_logs` (4,958 single + 1,291 batch) |
| 4,336 | 2.36 s | 0.54 ms | 64.7 ms | `INSERT INTO usage_events` (3,045 single + 1,291 batch) |
| 20,767 | 1.97 s | 0.095 ms | 16.0 ms | Effective budgets (`Budget::budgets_for`) |
| 6,413 | 1.58 s | 0.247 ms | 24.3 ms | Model resolution (`GatewayProviderModel::resolve_model`, cache stampede) |
| 20,386 | 1.36 s | 0.067 ms | 33.1 ms | Budget resets (`Budget::latest_resets_for_user`) |
| 461 | 1.16 s | 2.51 ms | 64.9 ms | `UPDATE gateway_api_keys SET last_used_at = NOW()` (row-lock storm) |
| 3,710 | 0.46 s | 0.125 ms | 10.2 ms | Credential lookup (`GatewayCredential::find`, cache stampede) |

`pg_stat_statements` during the **300 RPS after** run (21,000 requests):

| Calls | Total | Mean | Max | Statement |
| --- | --- | --- | --- | --- |
| 8,002 | 2.68 s | 0.334 ms | 3.11 ms | `INSERT INTO usage_events` (batched, fast path) |
| 8,002 | 1.52 s | 0.190 ms | 1.30 ms | `INSERT INTO gateway_request_logs` (batched, same tx) |
| 8,002 | 0.48 s | 0.060 ms | 0.86 ms | `INSERT INTO usage_spend_buckets` (statement trigger) |
| 32 | 1.90 ms | 0.059 ms | 0.17 ms | Budget spend (`Budget::spent_by_assignment`, hourly rollup) |
| 19 | 0.86 ms | 0.045 ms | 0.13 ms | Effective budgets (`Budget::budgets_for`, single-flight) |
| 19 | 0.34 ms | 0.018 ms | 0.03 ms | Budget resets (`Budget::latest_resets_for_user`, single-flight) |
| 17 | 1.17 ms | 0.069 ms | 0.10 ms | Model resolution (single-flight) |
| 15 | 1.61 ms | 0.107 ms | 0.27 ms | Credential lookup (single-flight) |
| 2 | 0.30 ms | 0.151 ms | 0.16 ms | `UPDATE gateway_api_keys SET last_used_at = NOW()` (debounced) |

`pg_stat_statements` during the **1,000 RPS after** run (70,000 requests):

| Calls | Total | Mean | Max | Statement |
| --- | --- | --- | --- | --- |
| 7,976 | 4.43 s | 0.556 ms | 24.98 ms | `INSERT INTO usage_events` (batched, ~8.8 rows/batch) |
| 7,976 | 3.25 s | 0.408 ms | 10.45 ms | `INSERT INTO gateway_request_logs` (batched, same tx) |
| 7,976 | 0.51 s | 0.065 ms | 1.13 ms | `INSERT INTO usage_spend_buckets` (statement trigger) |
| 23 | 19.1 ms | 0.832 ms | 10.16 ms | Credential lookup (single-flight) |
| 57 | 9.88 ms | 0.173 ms | 2.81 ms | Budget spend (`Budget::spent_by_assignment`, hourly rollup) |
| 45 | 7.56 ms | 0.168 ms | 1.58 ms | Model resolution (single-flight) |

To profile a run yourself, add `pg_stat_statements` to `shared_preload_libraries`, restart PostgreSQL, run `CREATE EXTENSION pg_stat_statements` in the `postgres` database, call `SELECT pg_stat_statements_reset()` before the run and then query:

```sql
SELECT calls, total_exec_time, mean_exec_time, max_exec_time, left(query, 80)
FROM pg_stat_statements s JOIN pg_database d ON d.oid = s.dbid
WHERE d.datname = 'oxidechat_bench' ORDER BY total_exec_time DESC LIMIT 10;
```

## Resource usage (RAM & CPU, before vs. after)

Sampled every 1 s (`ps -o rss,pcpu,cputime` on `OxideChat`, `docker stats` on PostgreSQL 16) on Apple M4 (10 cores, 32 GB RAM) across 30 s JSON + 30 s stream (+5 s warmup each):

| Run | OxideChat RSS (idle → peak) | OxideChat CPU (avg / peak / total) | Postgres CPU (avg / peak) | Postgres MEM (peak) |
| --- | --- | --- | --- | --- |
| 100 RPS (before) | 225.0 → 227.8 MiB (+2.8 MiB) | 15.3% / 65.7% / 10.35 s | 60.8% / 121.8% | 251.8 MiB |
| 100 RPS (after) | 225.5 → 228.3 MiB (+2.8 MiB) | 11.9% / 41.1% / 8.24 s | 7.4% / 15.0% | 223.8 MiB |
| 300 RPS (before) | 230.7 → 606.2 MiB (+375.5 MiB) | 21.3% / 71.8% / 20.39 s (118 RPS stream) | 233.8% / 295.9% | 493.9 MiB |
| 300 RPS (after) | 238.1 → 241.1 MiB (+3.0 MiB) | 21.7% / 30.4% / 15.74 s (300 RPS) | 10.8% / 28.5% | 250.5 MiB |
| 1,000 RPS (after) | 225.6 → 228.9 MiB (+3.3 MiB) | 53.7% / 76.9% / 37.37 s (1,000 RPS) | 14.3% / 31.0% | 416.7 MiB |

At 300 RPS before the fix, database pool queueing piled up thousands of waiting Tokio tasks and spiked OxideChat RSS by +375 MiB while pegging ~3 Postgres cores. After the fix, OxideChat RSS stays flat (+3.3 MiB above idle across 70,000 requests at 1,000 RPS), Postgres uses 14.3% of one core, and `usage_spend_buckets` stays at 600 kB (584 kB table + 16 kB index via PG 16 bottom-up index deletion). All in-memory caches and actors enforce hard entry caps (`GatewayCache`: 64 shards × 64 entries = 4,096 max per map; `BudgetLedger::cached_spend`: 4,096 max; `BudgetLedger::settled`: 0 entries when no DB spend query is in flight) and shrink sparse maps/deques during periodic eviction.

## Streamed replies waited 40 ms per event

The first runs showed streamed replies at 45 ms p50, against 3 ms for JSON replies (100 requests per second, 3 s). The server accepted connections with Nagle's algorithm on, so every small SSE write after the first waited for the client's delayed ACK. `main.rs` now sets `TCP_NODELAY` on every accepted connection, and a short run after the fix measured 5.6 ms p50 for streamed replies. The same fix went into Omniference's own server.
