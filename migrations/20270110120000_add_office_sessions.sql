-- Sessions of the Office add-in, which signs in with a token because the login cookie does not reach its frame.
ALTER TABLE sessions ADD COLUMN client TEXT NOT NULL DEFAULT 'browser' CHECK (client IN ('browser', 'office'));
ALTER TABLE sessions ADD COLUMN token_hash TEXT UNIQUE;
ALTER TABLE sessions ADD CONSTRAINT sessions_token_matches_client CHECK ((client = 'office') = (token_hash IS NOT NULL));

INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'settings.sessions.client.browser', 'Browser or app'),
    ('de', 'settings.sessions.client.browser', 'Browser oder App'),
    ('en', 'settings.sessions.client.office', 'Microsoft 365 add-in'),
    ('de', 'settings.sessions.client.office', 'Microsoft-365-Add-in')
ON CONFLICT (language, key_path) DO NOTHING;
