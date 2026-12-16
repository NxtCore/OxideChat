-- no-transaction
-- Note: For large production deployments, run `cargo sqlx migrate run` ahead of
-- application startup so concurrent index builds do not hit the 30s startup timeout.

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_gateway_request_logs_team_created
    ON gateway_request_logs (team_id, created_at DESC)
    WHERE team_id IS NOT NULL;
