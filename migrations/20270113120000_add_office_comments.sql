INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'office.tools.word_read_comments_and_changes.name', 'Read comments and changes'),
    ('de', 'office.tools.word_read_comments_and_changes.name', 'Kommentare und Änderungen lesen'),
    ('en', 'office.tools.word_read_comments_and_changes.description', 'Lists comments and tracked changes with their authors.'),
    ('de', 'office.tools.word_read_comments_and_changes.description', 'Listet Kommentare und nachverfolgte Änderungen mit ihren Verfassern auf.'),
    ('en', 'office.tools.word_comment.name', 'Write comments'),
    ('de', 'office.tools.word_comment.name', 'Kommentare schreiben'),
    ('en', 'office.tools.word_comment.description', 'Adds comments, and answers or resolves them.'),
    ('de', 'office.tools.word_comment.description', 'Fügt Kommentare hinzu, beantwortet sie oder markiert sie als erledigt.')
ON CONFLICT (language, key_path) DO NOTHING;
