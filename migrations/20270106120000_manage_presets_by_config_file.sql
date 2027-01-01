-- The configuration file also sets presets and arenas
ALTER TABLE config_file_entries
    DROP CONSTRAINT config_file_entries_kind_check,
    ADD CONSTRAINT config_file_entries_kind_check CHECK (kind IN ('setting', 'provider', 'sign_in', 'role', 'team', 'budget', 'model', 'gateway_model', 'gateway_alias', 'tool', 'mcp_server', 'preset', 'arena'));

INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'settings.config_file.preset_hint', 'This preset comes from the configuration file of the server. Change it there and restart OxideChat.'),
    ('de', 'settings.config_file.preset_hint', 'Dieses Preset stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat.'),
    ('en', 'settings.config_file.arena_hint', 'This arena comes from the configuration file of the server. Change it there and restart OxideChat.'),
    ('de', 'settings.config_file.arena_hint', 'Diese Arena stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat.')
ON CONFLICT (language, key_path) DO NOTHING;
