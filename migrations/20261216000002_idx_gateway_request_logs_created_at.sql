-- no-transaction
-- Note: For large production deployments, run `cargo sqlx migrate run` ahead of
-- application startup so concurrent index builds do not hit the 30s startup timeout.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_gateway_request_logs_created_at
    ON gateway_request_logs (created_at DESC);
