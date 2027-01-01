INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'office.tools.word_edit.name', 'Edit the document'),
    ('de', 'office.tools.word_edit.name', 'Dokument bearbeiten'),
    ('en', 'office.tools.word_edit.description', 'Changes text. Word tracks every change, so you can accept or reject it.'),
    ('de', 'office.tools.word_edit.description', 'Ändert Text. Word verfolgt jede Änderung nach, damit du sie annehmen oder ablehnen kannst.'),
    ('en', 'chat.tool_selector.office.reading_always_on', 'Reading is always on'),
    ('de', 'chat.tool_selector.office.reading_always_on', 'Lesen ist immer aktiv')
ON CONFLICT (language, key_path) DO NOTHING;

DELETE FROM i18n_translations WHERE key_path = 'chat.tool_selector.office.always_on';
