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
4. It reads back the usage events, request logs and the key budget's `spent`, and compares them with the number of requests sent.

Every gateway request goes through the production path: key authentication and the gateway cache, model access, budget reservation (`BudgetLedger`, which evaluates the key and team budgets), limiter admission, Omniference with `OxideCostSink`, one `usage_events` row and one `gateway_request_logs` row per request, and the reconciliation of the reservation.

## Machine

The machine is one cloud VM with 4 vCPUs (Intel Xeon @ 2.30 GHz) and 15 GB RAM, running Linux 6.18, PostgreSQL 16 and Rust 1.97 (release build). The load generator, fake upstream, OxideChat and PostgreSQL share the 4 vCPUs. Each table comes from one run on a fresh database.

## Results

Latency is in milliseconds, measured from the moment each request was due (open loop; see Omniference's method). The JSON run goes first, then the streamed run on the same database.

### 100 requests per second

| Setup | Reply | Target RPS | Achieved RPS | OK | Errors | p50 | p90 | p99 | p99.9 | max | First byte p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct | json | 100 | 100.0 | 3000 | 0 | 1.90 | 2.34 | 2.66 | 3.48 | 5.40 | 1.90 |
| direct | stream | 100 | 100.0 | 3000 | 0 | 1.12 | 1.54 | 2.03 | 3.57 | 5.42 | 1.10 |
| oxidechat | json | 100 | 100.0 | 3000 | 0 | 4.68 | 5.95 | 7.85 | 10.24 | 12.35 | 4.68 |
| oxidechat | stream | 100 | 100.0 | 3000 | 0 | 9.45 | 11.96 | 15.66 | 20.03 | 23.28 | 9.22 |

OxideChat received 7,000 requests, warm-up included. It recorded 7,000 usage events and 7,000 successful request logs. The key budget's `spent` was USD 0.616, which equals 7,000 × USD 0.000088 and matches the summed usage events.

### 300 requests per second

| Setup | Reply | Target RPS | Achieved RPS | OK | Errors | p50 | p90 | p99 | p99.9 | max | First byte p50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| direct | json | 300 | 300.0 | 9000 | 0 | 1.28 | 1.89 | 2.29 | 3.54 | 9.84 | 1.28 |
| direct | stream | 300 | 300.0 | 9000 | 0 | 1.42 | 2.02 | 2.43 | 3.58 | 5.59 | 1.40 |
| oxidechat | json | 300 | 256.1 | 9000 | 0 | 489.48 | 4348.38 | 5906.88 | 6280.06 | 6410.23 | 489.47 |
| oxidechat | stream | 300 | 110.7 | 5972 | 3028 | 16026.78 | 28613.64 | 29945.84 | 30050.00 | 30082.08 | 15982.31 |

OxideChat cannot sustain 300 requests per second on this machine. The 3,028 errors are HTTP 500s: requests waited 10 s for a database connection from the pool of 50 (`pool timed out while waiting for an open connection`). OxideChat received 21,000 requests, warm-up included. It recorded 18,019 usage events and 19,460 request logs, 18,019 of them successful. The key budget's `spent` matched the usage events.

## Where the time goes

`pg_stat_statements` during the 300 requests per second run:

| Calls | Total | Mean | Max | Statement |
| --- | --- | --- | --- | --- |
| 19,191 | 2,248 s | 117 ms | 440 ms | Budget spend (`Budget::spent_by_assignment`) |
| 4,655 | 2.0 s | 0.4 ms | 773 ms | `INSERT INTO usage_events` (batched, several rows per call) |
| 6,096 | 1.6 s | 0.3 ms | 45 ms | `INSERT INTO gateway_request_logs` (batched) |
| 20,679 | 0.8 s | 0.04 ms | 14 ms | Effective budgets |

Every admission sums `usage_events` for each budget window again: `SUM(cost_total)` over every event since the window started, joined on an `OR` of key, team and user conditions. One request therefore costs time in proportion to the number of requests already recorded in the window. At 100 requests per second this statement averaged 1.2 ms after 2,400 events. At 300 it averaged 117 ms and needed 2,248 s of database time in a run of about 75 s, far more than 4 vCPUs provide. The pool then ran dry. The same effect makes the streamed rows slower than the JSON rows above, because the streamed run starts on a table that already holds the JSON run's events.

A fresh database therefore flatters OxideChat. A monthly budget with months of traffic sums far more rows than this benchmark's few thousand. Keeping each budget's spend in `BudgetLedger` (load it once, then add each reconciled cost), or in a counter row updated with each usage event, would make admission independent of history.

To profile a run yourself, add `pg_stat_statements` to `shared_preload_libraries`, restart PostgreSQL, run `CREATE EXTENSION pg_stat_statements` in the `postgres` database, call `SELECT pg_stat_statements_reset()` before the run and then query:

```sql
SELECT calls, total_exec_time, mean_exec_time, max_exec_time, left(query, 80)
FROM pg_stat_statements s JOIN pg_database d ON d.oid = s.dbid
WHERE d.datname = 'oxidechat_bench' ORDER BY total_exec_time DESC LIMIT 10;
```

## Streamed replies waited 40 ms per event

The first runs showed streamed replies at 45 ms p50, against 3 ms for JSON replies (100 requests per second, 3 s). The server accepted connections with Nagle's algorithm on, so every small SSE write after the first waited for the client's delayed ACK. `main.rs` now sets `TCP_NODELAY` on every accepted connection, and a short run after the fix measured 5.6 ms p50 for streamed replies. The same fix went into Omniference's own server.
