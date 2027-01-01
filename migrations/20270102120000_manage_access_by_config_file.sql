-- The configuration file also sets sign-in providers, roles and teams
ALTER TABLE config_file_entries
    DROP CONSTRAINT config_file_entries_kind_check,
    ADD CONSTRAINT config_file_entries_kind_check CHECK (kind IN ('setting', 'provider', 'sign_in', 'role', 'team')),
    ADD COLUMN access JSONB,  -- team: the providers and models it may use, by their names in the file; looked up again after every model sync
    ADD CONSTRAINT config_file_entries_access_check CHECK ((kind = 'team') = (access IS NOT NULL));

INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'settings.config_file.sign_in_hint', 'This sign-in provider comes from the configuration file of the server. Change it there and restart OxideChat.'),
    ('de', 'settings.config_file.sign_in_hint', 'Dieser Anmeldeanbieter stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat.'),
    ('en', 'settings.config_file.role_hint', 'This role comes from the configuration file of the server. Change it there and restart OxideChat. You can still give it to users.'),
    ('de', 'settings.config_file.role_hint', 'Diese Rolle stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat. Benutzern zuweisen können Sie sie weiterhin.'),
    ('en', 'settings.config_file.team_hint', 'This team comes from the configuration file of the server. Change it there and restart OxideChat. Its members and budget are still managed here.'),
    ('de', 'settings.config_file.team_hint', 'Dieses Team stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat. Mitglieder und Budget verwalten Sie weiterhin hier.')
ON CONFLICT (language, key_path) DO NOTHING;
