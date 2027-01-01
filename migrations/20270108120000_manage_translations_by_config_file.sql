-- The configuration file also manages edited translations and the SCIM tokens of sign-in providers.
ALTER TABLE config_file_entries
    DROP CONSTRAINT config_file_entries_kind_check,
    ADD CONSTRAINT config_file_entries_kind_check CHECK (kind IN ('setting', 'provider', 'sign_in', 'role', 'team', 'budget', 'model', 'gateway_model', 'gateway_alias', 'tool', 'mcp_server', 'preset', 'arena', 'guardrail', 'notice', 'scim_token', 'translation'));
