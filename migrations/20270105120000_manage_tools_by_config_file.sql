-- The configuration file also sets tools and MCP servers
ALTER TABLE config_file_entries
    DROP CONSTRAINT config_file_entries_kind_check,
    ADD CONSTRAINT config_file_entries_kind_check CHECK (kind IN ('setting', 'provider', 'sign_in', 'role', 'team', 'budget', 'model', 'gateway_model', 'gateway_alias', 'tool', 'mcp_server'));

INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'settings.config_file.tool_hint', 'This tool comes from the configuration file of the server. Change it there and restart OxideChat.'),
    ('de', 'settings.config_file.tool_hint', 'Dieses Tool stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat.'),
    ('en', 'settings.config_file.mcp_server_hint', 'This MCP server comes from the configuration file of the server. Change it there and restart OxideChat.'),
    ('de', 'settings.config_file.mcp_server_hint', 'Dieser MCP-Server stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat.')
ON CONFLICT (language, key_path) DO NOTHING;
