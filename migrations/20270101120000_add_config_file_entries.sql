-- What the configuration file (OXIDECHAT_CONFIG) sets; the settings pages cannot change it
CREATE TABLE config_file_entries (
    kind TEXT NOT NULL CHECK (kind IN ('setting', 'provider')),
    key TEXT NOT NULL,  -- setting: key in app_config; provider: key in the file
    entity_id UUID,  -- the row an entry of the file manages; NULL for settings
    refs TEXT[],  -- providers, or models as <provider>/<model>, a setting names; looked up again after every model sync
    PRIMARY KEY (kind, key),
    UNIQUE (kind, entity_id),
    CHECK ((kind = 'setting') = (entity_id IS NULL))
);

INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'errors.managed_by_config_file', 'This is set in the configuration file of the server. Change it there and restart OxideChat.'),
    ('de', 'errors.managed_by_config_file', 'Dies ist in der Konfigurationsdatei des Servers festgelegt. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat.'),
    ('en', 'settings.config_file.badge', 'Configuration file'),
    ('de', 'settings.config_file.badge', 'Konfigurationsdatei'),
    ('en', 'settings.config_file.setting_hint', 'Set in the configuration file of the server and only changeable there.'),
    ('de', 'settings.config_file.setting_hint', 'In der Konfigurationsdatei des Servers festgelegt und nur dort änderbar.'),
    ('en', 'settings.config_file.provider_hint', 'This provider comes from the configuration file of the server. Change it there and restart OxideChat. Testing it, syncing its models and its billing key still work here.'),
    ('de', 'settings.config_file.provider_hint', 'Dieser Anbieter stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat. Verbindungstest, Modellabgleich und Abrechnungsschlüssel funktionieren weiterhin hier.')
ON CONFLICT (language, key_path) DO NOTHING;
