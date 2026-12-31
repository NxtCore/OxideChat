-- The configuration file also sets gateway models, the aliases of provider models and the gateway limits of teams
ALTER TABLE config_file_entries
    DROP CONSTRAINT config_file_entries_kind_check,
    ADD CONSTRAINT config_file_entries_kind_check CHECK (kind IN ('setting', 'provider', 'sign_in', 'role', 'team', 'budget', 'model', 'gateway_model', 'gateway_alias')),
    DROP CONSTRAINT config_file_entries_entity_check,
    ADD CONSTRAINT config_file_entries_entity_check CHECK ((kind IN ('setting', 'model', 'gateway_alias')) = (entity_id IS NULL)),
    ADD COLUMN wanted JSONB;  -- gateway_model: its targets, by the names of the models in the file; looked up again after every model sync

INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'settings.config_file.gateway_model_hint', 'This gateway model comes from the configuration file of the server. Change it there and restart OxideChat.'),
    ('de', 'settings.config_file.gateway_model_hint', 'Dieses Gateway-Modell stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat.'),
    ('en', 'settings.config_file.gateway_team_hint', 'The configuration file of the server sets what the API keys of this team may do. Change it there and restart OxideChat.'),
    ('de', 'settings.config_file.gateway_team_hint', 'Die Konfigurationsdatei des Servers legt fest, was die API-Schlüssel dieses Teams dürfen. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat.')
ON CONFLICT (language, key_path) DO NOTHING;
