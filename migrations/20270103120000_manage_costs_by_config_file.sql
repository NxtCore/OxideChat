-- The configuration file also sets budgets and models
ALTER TABLE config_file_entries
    DROP CONSTRAINT config_file_entries_kind_check,
    ADD CONSTRAINT config_file_entries_kind_check CHECK (kind IN ('setting', 'provider', 'sign_in', 'role', 'team', 'budget', 'model')),
    DROP CONSTRAINT config_file_entries_check,
    ADD CONSTRAINT config_file_entries_entity_check CHECK ((kind IN ('setting', 'model')) = (entity_id IS NULL)),
    ADD COLUMN model JSONB,  -- model: what the file sets of it; its key names the model, which may only exist after a model sync
    ADD CONSTRAINT config_file_entries_model_check CHECK ((kind = 'model') = (model IS NOT NULL));

INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'settings.config_file.budget_hint', 'This budget comes from the configuration file of the server. Change it there and restart OxideChat. You can still assign it to users.'),
    ('de', 'settings.config_file.budget_hint', 'Dieses Budget stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat. Benutzern zuweisen können Sie es weiterhin.'),
    ('en', 'settings.config_file.model_hint', 'The configuration file of the server sets this: {fields}. Change it there and restart OxideChat.'),
    ('de', 'settings.config_file.model_hint', 'Die Konfigurationsdatei des Servers legt Folgendes fest: {fields}. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat.')
ON CONFLICT (language, key_path) DO NOTHING;
