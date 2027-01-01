-- The configuration file also sets guardrails and notices
ALTER TABLE config_file_entries
    DROP CONSTRAINT config_file_entries_kind_check,
    ADD CONSTRAINT config_file_entries_kind_check CHECK (kind IN ('setting', 'provider', 'sign_in', 'role', 'team', 'budget', 'model', 'gateway_model', 'gateway_alias', 'tool', 'mcp_server', 'preset', 'arena', 'guardrail', 'notice'));

INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'settings.config_file.guardrail_hint', 'This rule comes from the configuration file of the server. Change it there and restart OxideChat. You can still test it here.'),
    ('de', 'settings.config_file.guardrail_hint', 'Diese Regel stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat. Testen können Sie sie weiterhin hier.'),
    ('en', 'settings.config_file.notice_hint', 'This notice comes from the configuration file of the server. Change it there and restart OxideChat.'),
    ('de', 'settings.config_file.notice_hint', 'Dieser Hinweis stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat.'),
    ('en', 'notices.admin.view', 'View'),
    ('de', 'notices.admin.view', 'Ansehen'),
    ('en', 'notices.admin.view_notice', 'Notice'),
    ('de', 'notices.admin.view_notice', 'Hinweis')
ON CONFLICT (language, key_path) DO NOTHING;
