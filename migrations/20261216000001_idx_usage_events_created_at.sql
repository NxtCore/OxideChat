-- no-transaction
-- Note: For large production deployments, run `cargo sqlx migrate run` ahead of
-- application startup so concurrent index builds do not hit the 30s startup timeout.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_usage_events_created_at
    ON usage_events (created_at DESC);
