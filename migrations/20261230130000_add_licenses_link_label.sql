INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'open_source.licenses', 'Licenses'),
    ('de', 'open_source.licenses', 'Lizenzen')
ON CONFLICT (language, key_path) DO NOTHING;
