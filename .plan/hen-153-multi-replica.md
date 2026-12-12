# HEN-153: several OxideChat replicas with shared budgets and limits

Status: design, waiting for review. Nothing below is built yet.

## Goal and non-goals

Two or more replicas behind one load balancer, with no sticky sessions, enforce the same budgets and rate limits, and Stop works on whichever replica gets the request. Postgres is the only shared component. Redis is not needed: every decision below is a short transaction on rows that Postgres already stores or can store cheaply, and the extra round trips fit the latency budget (checked by the HEN-161 benchmark before merging). The `Mutex` ban still applies: replicas keep using actors, `ArcSwap` and atomics locally.

Not in scope: zero-downtime upgrades and migrations across replica versions (HEN-154), and splitting work between replicas (the background jobs below are already safe to run on all of them).

## What holds process state today

| State | Where | Shared needed? | Decision |
| --- | --- | --- | --- |
| In-flight budget reservations | `BudgetLedger` actor (`src/types/budgets/ledger.rs`) | Yes: each replica only sees its own in-flight estimates, so N replicas can overspend by N times the in-flight amount | Move to Postgres |
| Rate buckets and concurrency counts | `GatewayLimiter` actor (`src/types/gateway/limiter.rs`) | Yes: each replica would grant the full limit | New Postgres backend behind the existing `GatewayLimitBackend` trait |
| Running turns (Stop, `subagent_running`, `interrupted`) | `JobState::running_turns` (`RunningTurns`, `ArcSwap`) | Yes | Table plus `NOTIFY` |
| Pending browser tool results | `JobState::client_tool_pending` | Yes: the browser's POST can land on another replica than the stream waiting for it | `NOTIFY` |
| Fallback cooldowns | `COOLDOWNS` (`fallback.rs`, `ArcSwap`, 30 s) | No, only an optimisation | Per replica, documented; optional `NOTIFY` |
| Admin config | `Config` (`ArcSwap`) | Yes: a PATCH only updates the replica that served it | Reload on `NOTIFY` |
| Engine: providers, discovered models, pushed prices | `OF_ENGINE` (`ArcSwap`) | Yes: provider edits and price overrides only reach one replica | Rebuild or push on `NOTIFY` |
| Gateway caches (keys, policies, models, guard, budgets) | `gateway/cache.rs` (5 s TTL, epoch invalidation) | Yes for revocation: another replica serves a revoked key for up to 5 s | Bump epochs on `NOTIFY` |
| Route pins, gateway pins, guard verdicts, usage, logs | Postgres already | Already shared | None |
| External pgvector pools (`PG_POOLS`) | Per process | No | None, but see pool sizing |

## One mechanism for broadcasts

Add `src/types/cluster.rs`: one `PgListener` task per replica on the channel `oxide_cluster`, started from `main` next to the jobs. A payload is small JSON: `{"kind": "config"|"engine"|"cache"|"stop"|"tool_result"|"cooldown", ...}`. Senders call `Cluster::notify(&pool, event)`, which runs `SELECT pg_notify('oxide_cluster', $1)`; inside a transaction the notification is only delivered on commit, which is what config and price writes want. Each replica gets a random `replica_id` at start and ignores nothing (it receives its own notifications too, so local and remote paths are the same code).

`LISTEN` drops notifications while the listener reconnects. On reconnect the task treats every kind as received once (reload config, rebuild engine, bump all cache epochs). That costs one reload per reconnect and keeps the protocol free of sequence numbers. `stop` and `tool_result` cannot be replayed this way, which is why both also have rows (below).

## Two tables

Everything that is in flight is a row a replica owns until it finishes, and every such row has to disappear when its replica dies. One table holds all of them:

```sql
CREATE TABLE cluster_leases (
    id          uuid NOT NULL,
    kind        text NOT NULL CHECK (kind IN ('replica', 'budget', 'inflight', 'turn', 'tool_call')),
    scope       text NOT NULL,   -- budget scope, 'team:<id>' / 'key:<id>', chat ID, call ID, replica ID
    amount      numeric NOT NULL DEFAULT 0,
    payload     jsonb,
    replica_id  uuid NOT NULL,
    finalized_at timestamptz,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (kind, id, scope)
);
CREATE INDEX ON cluster_leases (kind, scope);
CREATE INDEX ON cluster_leases (replica_id);
CREATE UNIQUE INDEX ON cluster_leases (scope) WHERE kind = 'turn' AND (payload->>'exclusive')::boolean;
```

The other table is `gateway_rate_buckets` (below), which is state rather than something in flight.

- **Replica heartbeat**: each replica keeps a `replica` lease (`scope` = its own ID) and touches `updated_at` every 10 s. The cleanup job (every 15 s, on every replica, idempotent) deletes a replica lease older than 30 s together with every lease of that replica. Over-refusal after a crash is therefore bounded to about 30 s, and never turns into overspend. A listener reconnect does not lose anything, since liveness is a row, not a connection.
- **Release from `Drop`**: guards cannot await, so `BudgetReservation`, `GatewayReservation` and `RunningTurn` send their ID to one per-replica actor that runs the `DELETE`, as the ledger and limiter actors do today.

## Budgets

Today `Budget::checks` reads stored spend from `usage_events`, which is already shared. Only in-flight reservations are local. The `epoch` and `settled_since` machinery exists to count usage that was stored between reading spend and admitting. In Postgres that race goes away when admission and settling take the same lock.

A reservation is one `budget` lease per enforced scope (`scope` = `<assignment_id>` or `<assignment_id>:<user_id>`, `amount` = the estimate), all with the reservation's ID.

- **Reserve**: one transaction. Take `pg_advisory_xact_lock(hashtextextended(scope, 0))` for every enforced scope, sorted so two requests never deadlock. Under the locks, load the checks (the existing `Budget::checks` query) and `SUM(amount)` of the scope's `budget` leases, apply the same rule as `Owner::admit` (block, warn, allow; `within` subtracts the parent's own amount), insert the rows, commit.
- **Settle**: the cost sink writes the usage row and deletes the reservation rows in one transaction that takes the same advisory locks. Spend and reservation can then never both count or both be missing, so `epoch` and `settled_since` are deleted. `OxideCostQueue` already batches inserts: the batch transaction takes the locks of all its scopes, sorted.
- **Reconcile**: `UPDATE ... SET amount = $actual` under the scope locks.
- **Release** (guard dropped): `DELETE ... WHERE finalized_at IS NULL` through the per-replica actor. `finalize` sets `finalized_at`, and the cleanup job also drops finalized leases older than `SETTLE_TIMEOUT`, as `evict` does now.

The public API of `BudgetLedger` stays (`reserve`, `reserve_for_model*`, `admit_checks`, `release`, `finalize`, `reconcile`, `settle`), so web chat, the gateway, guard checks, RAG and the image tool do not change. `admit_checks`/`admit_at` take checks loaded outside the lock; they reload under the lock instead and keep their signatures.

Cost: one transaction per reservation (lock, two indexed reads, insert) and nothing extra on settle beyond the existing insert. All requests of one hot scope (a team budget) serialise on its lock for about a millisecond, which caps one scope at roughly 1,000 admissions per second. That is above anything a single team sends; HEN-161 measures it.

## Rate limits and concurrency

`GatewayLimitBackend` already abstracts `admit`/`reconcile`, so add `PostgresLimiter` and pick it with `CLUSTER=postgres` (default: the current actor, so single-replica installs keep zero extra round trips).

```sql
CREATE TABLE gateway_rate_buckets (
    key        text PRIMARY KEY,        -- the existing BucketKey, serialised
    level      bigint NOT NULL,         -- fill in the limiter's SCALE units
    updated_at timestamptz NOT NULL
);
```

Concurrency is two `inflight` leases per admitted request (`scope` = `team:<id>` and `key:<id>`), with the charged bucket keys in `payload` for reconcile.

- **Admit**: one transaction. `SELECT ... FOR UPDATE` the request's buckets in key order (upsert missing ones as full), refill each from `updated_at` to `now()` with the same arithmetic as `Bucket::refill`, check every bucket and both concurrency caps (`COUNT(*)` of `inflight` leases for team and key, under an advisory lock per team and per key), and only if all pass write the charged levels and insert the two leases. Retry-after comes from the same `Bucket::wait`. The bucket arithmetic moves into functions both backends call, so they cannot drift.
- **Reconcile**: add the difference between estimated and actual tokens back to the buckets the record charged; the charged keys are in the lease's `payload`.
- **Release**: delete the leases through the per-replica actor; crashed replicas are cleaned by the heartbeat job.
- Expired buckets (full and untouched for longer than their window) are deleted by the same job.

## Stop and other running-turn checks

A running turn is a `turn` lease (`id` = turn ID, `scope` = chat ID, `payload` = `{"exclusive": bool}`). `RunningTurns` keeps its local map (the cancellation tokens live there), inserts the lease on `start` and deletes it when `RunningTurn` drops. The partial unique index replaces the `exclusive` check, so two replicas cannot both start a subagent turn. `is_running` and `running_among` read the table. `stop` cancels locally if it can, and otherwise checks the table and sends `{"kind": "stop", "chat_id"}`; the owning replica cancels its token. The route keeps answering `{"stopped": bool}`, now "a turn was running and was asked to stop". Rows of crashed replicas are removed by the heartbeat job, so a chat whose replica died shows `interrupted` again after about 30 s, as it does today after a restart.

## Browser tool results

The stream that waits for a browser tool result is on one replica, and the browser's `POST .../stream/tool-result` can reach another. While a call is pending, `register` keeps a `tool_call` lease (`scope` = call ID, `payload` = `{"user_id"}`). `resolve` tries the local registration first; otherwise it writes the result into the lease's `payload` (results can exceed `NOTIFY`'s 8,000-byte payload), sends `{"kind": "tool_result", "call_id"}`, and answers `true` when the lease existed. The owning replica reads the result from the row and deletes it.

## Config, engine and caches

- `Config::apply_update` and every write that today calls `push_to_engine`, rebuilds the engine or calls `gateway::cache::invalidate_*` also sends the matching notification in the same transaction. The listener reloads `Config` from the database, rebuilds the engine (or re-pushes prices) and bumps the epochs. The local call stays, so the replica that served the write is current before it answers.
- Revoking a key or disabling a team therefore applies everywhere within one notification round trip instead of the 5 s cache TTL.

## Fallback cooldowns

Stay per replica. A cooldown only saves an attempt at a failing target; each replica finds out on its own first failure, and correctness (budgets, refusals, logging) does not depend on it. The docs say so. If the duplicate failed attempts matter in practice, a `cooldown` notification can fill the other replicas' `COOLDOWNS` maps: failures are rare, so the traffic is negligible. Not built in the first PR.

## Background jobs

All jobs in `src/jobs.rs` are safe to run on every replica: prunes are idempotent `DELETE`s, the RAG ingest workers claim with `FOR UPDATE SKIP LOCKED`, exchange rates upsert. They run N times, which is harmless. Jobs that call providers on a timer (model sync, health checks) should run on one replica: take `pg_try_advisory_lock(job_key)` at the start of each run and skip the run when it is held.

## Connection pools

Every replica opens `DB_MAX_CONNECTIONS` connections (default in `main.rs`), plus one listener connection. The docs must say: `replicas × (DB_MAX_CONNECTIONS + 1)` must stay below Postgres's `max_connections` (100 by default), or use PgBouncer in transaction mode. `LISTEN` does not work through a transaction-mode PgBouncer, so the listener gets its own `CLUSTER_LISTEN_URL` (default `DATABASE_URL`) that may bypass it. External pgvector pools are per replica as well.

## Configuration

One switch, `CLUSTER=postgres`, turns on the Postgres limiter, the cluster listener and the heartbeat. Budgets, running turns and tool calls always use `cluster_leases`: one code path is simpler than two, and the cost is one short transaction per reservation (to be confirmed by HEN-161; if a single replica measurably loses throughput, the in-memory ledger stays as the non-cluster backend behind the same API).

## How we prove it

A new e2e-level test binary under `tests/cluster/` (Rust, `#[ignore]`, run in CI with the e2e Postgres) starts three `OxideChat` processes on one database and a fake upstream that answers after a random 10–200 ms with a known cost, and talks to them round robin:

1. **No overspend**: a user budget of $1.00, requests that each cost exactly $0.01 with an estimate of $0.01, 500 concurrent requests across the replicas. Afterwards `SUM(usage_events.cost) <= 1.00` and exactly 100 requests succeeded. Repeat with estimates that over- and under-shoot the actual cost (reconcile path): spend may exceed the budget only by what the last admitted requests underestimated, the same bound as on one replica today.
2. **No false refusals**: the same budget with 99 requests in flight: every one succeeds, and after all settle there is no `budget` lease left.
3. **Crash**: kill one replica with requests in flight; within 30 s its leases are gone, and the budget admits again exactly up to the stored spend.
4. **Rate limits**: a key limit of 60 requests per minute and a concurrency cap of 5 across three replicas: at most 60 admitted in the first window (allowing the refill during the test) and never more than 5 in flight (the fake upstream counts concurrent requests).
5. **Stop**: start a streaming turn through replica A, send Stop to replica B, and check that the stream ends with finish reason `stopped` and the answer so far is saved.
6. **Config**: change a setting and revoke a key on replica A; replica B reflects both on its next request.

The existing `#[sqlx::test]` ledger tests keep running against the new backend, with two `BudgetLedger` instances on one database standing in for two replicas.

## Delivery

1. Cluster listener, heartbeat, config/engine/cache notifications, per-job advisory locks, docs page (pool sizing, `CLUSTER`, cooldowns per replica).
2. Budgets in Postgres.
3. Postgres limiter.
4. Running turns and browser tool results.
5. The cross-replica test (built with step 2 and extended by each step).

## Open questions

- Should `CLUSTER=postgres` also be the default once HEN-161 shows no measurable loss? That would remove the actor backends entirely.
- Rows keyed by `hashtextextended` share lock slots on hash collisions. That only serialises unrelated scopes, never breaks correctness; acceptable?
