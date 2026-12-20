-- Full-text search columns and GIN indexes for chats and messages
ALTER TABLE chats
    ADD COLUMN IF NOT EXISTS search TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', COALESCE(title, ''))) STORED;

CREATE INDEX IF NOT EXISTS idx_chats_search ON chats USING GIN (search);

ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS search TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED;

CREATE INDEX IF NOT EXISTS idx_messages_search ON messages USING GIN (search);
CREATE INDEX IF NOT EXISTS idx_messages_chat_active ON messages (chat_id) WHERE is_active_fork = true;

-- i18n translations (English & German) for chat search, pagination, archived chats, export, and import
INSERT INTO i18n_translations (language, key_path, value) VALUES
    -- Sidebar pagination & search trigger
    ('en', 'chat.list.load_more', 'Load more'),
    ('de', 'chat.list.load_more', 'Mehr laden'),
    ('en', 'chat.list.loading_more', 'Loading...'),
    ('de', 'chat.list.loading_more', 'Wird geladen...'),
    ('en', 'chat.list.search_chats', 'Search chats'),
    ('de', 'chat.list.search_chats', 'Chats durchsuchen'),

    -- Chat search modal
    ('en', 'chat.search.title', 'Search chats'),
    ('de', 'chat.search.title', 'Chats durchsuchen'),
    ('en', 'chat.search.description', 'Search across your chat titles and messages.'),
    ('de', 'chat.search.description', 'Durchsuchen Sie Ihre Chat-Titel und Nachrichten.'),
    ('en', 'chat.search.placeholder', 'Search conversations...'),
    ('de', 'chat.search.placeholder', 'Unterhaltungen durchsuchen...'),
    ('en', 'chat.search.current_workspace', 'Current workspace'),
    ('de', 'chat.search.current_workspace', 'Aktueller Arbeitsbereich'),
    ('en', 'chat.search.all_workspaces', 'All workspaces'),
    ('de', 'chat.search.all_workspaces', 'Alle Arbeitsbereiche'),
    ('en', 'chat.search.include_archived', 'Include archived'),
    ('de', 'chat.search.include_archived', 'Archivierte einschließen'),
    ('en', 'chat.search.initial_hint', 'Type to search chat titles and message content.'),
    ('de', 'chat.search.initial_hint', 'Tippen Sie, um Chat-Titel und Nachrichten zu durchsuchen.'),
    ('en', 'chat.search.no_results', 'No matching conversations found.'),
    ('de', 'chat.search.no_results', 'Keine passenden Unterhaltungen gefunden.'),
    ('en', 'chat.search.error', 'Search failed. Please try again.'),
    ('de', 'chat.search.error', 'Suche fehlgeschlagen. Bitte versuchen Sie es erneut.'),
    ('en', 'chat.search.archived_badge', 'Archived'),
    ('de', 'chat.search.archived_badge', 'Archiviert'),
    ('en', 'chat.search.keyboard_hint', 'Use ↑↓ to navigate, Enter to open, Esc to close'),
    ('de', 'chat.search.keyboard_hint', '↑↓ zum Navigieren, Enter zum Öffnen, Esc zum Schließen'),

    -- Archived chats dialog
    ('en', 'sidebar.archived_chats', 'Archived chats'),
    ('de', 'sidebar.archived_chats', 'Archivierte Chats'),
    ('en', 'chat.archived.title', 'Archived chats'),
    ('de', 'chat.archived.title', 'Archivierte Chats'),
    ('en', 'chat.archived.description', 'Browse, open, restore, or permanently delete your archived conversations.'),
    ('de', 'chat.archived.description', 'Durchsuchen, öffnen, wiederherstellen oder löschen Sie Ihre archivierten Unterhaltungen dauerhaft.'),
    ('en', 'chat.archived.empty', 'No archived chats yet.'),
    ('de', 'chat.archived.empty', 'Noch keine archivierten Chats.'),
    ('en', 'chat.archived.open', 'Open chat'),
    ('de', 'chat.archived.open', 'Chat öffnen'),
    ('en', 'chat.archived.unarchive', 'Unarchive'),
    ('de', 'chat.archived.unarchive', 'Wiederherstellen'),
    ('en', 'chat.archived.delete', 'Delete permanently'),
    ('de', 'chat.archived.delete', 'Dauerhaft löschen'),
    ('en', 'chat.archived.delete_confirm', 'Are you sure you want to permanently delete this archived chat? This cannot be undone.'),
    ('de', 'chat.archived.delete_confirm', 'Möchten Sie diesen archivierten Chat wirklich dauerhaft löschen? Dies kann nicht rückgängig gemacht werden.'),
    ('en', 'chat.archived.unarchived_toast', 'Chat restored from archive.'),
    ('de', 'chat.archived.unarchived_toast', 'Chat aus dem Archiv wiederhergestellt.'),

    -- Export JSON & Markdown
    ('en', 'chat.context_menu.export_json', 'Export as JSON'),
    ('de', 'chat.context_menu.export_json', 'Als JSON exportieren'),
    ('en', 'chat.context_menu.export_markdown', 'Export as Markdown'),
    ('de', 'chat.context_menu.export_markdown', 'Als Markdown exportieren'),
    ('en', 'chat.export.failed', 'Failed to export chat.'),
    ('de', 'chat.export.failed', 'Chat konnte nicht exportiert werden.'),

    -- Import chats dialog
    ('en', 'sidebar.import_chats', 'Import chats'),
    ('de', 'sidebar.import_chats', 'Chats importieren'),
    ('en', 'chat.import.title', 'Import chats'),
    ('de', 'chat.import.title', 'Chats importieren'),
    ('en', 'chat.import.description', 'Import conversations from an OxideChat JSON export or a ChatGPT conversations.json file.'),
    ('de', 'chat.import.description', 'Importieren Sie Unterhaltungen aus einem OxideChat-JSON-Export oder einer ChatGPT-conversations.json-Datei.'),
    ('en', 'chat.import.workspace_label', 'Target workspace'),
    ('de', 'chat.import.workspace_label', 'Ziel-Arbeitsbereich'),
    ('en', 'chat.import.select_file', 'Select a .json file or drag and drop it here'),
    ('de', 'chat.import.select_file', 'Wählen Sie eine .json-Datei aus oder ziehen Sie sie hierher'),
    ('en', 'chat.import.supported_formats', 'Supports OxideChat JSON (single or multi-chat) and ChatGPT conversations.json (max 25 MB).'),
    ('de', 'chat.import.supported_formats', 'Unterstützt OxideChat-JSON (einzeln oder mehrere) und ChatGPT conversations.json (max. 25 MB).'),
    ('en', 'chat.import.submit', 'Import'),
    ('de', 'chat.import.submit', 'Importieren'),
    ('en', 'chat.import.importing', 'Importing...'),
    ('de', 'chat.import.importing', 'Wird importiert...'),
    ('en', 'chat.import.success', 'Imported {imported} chat(s).'),
    ('de', 'chat.import.success', '{imported} Chat(s) importiert.'),
    ('en', 'chat.import.skipped_summary', 'Skipped {skipped} empty or unsupported conversation(s).'),
    ('de', 'chat.import.skipped_summary', '{skipped} leere oder nicht unterstützte Unterhaltung(en) übersprungen.'),
    ('en', 'chat.import.error.invalid_json', 'The uploaded file is not valid JSON.'),
    ('de', 'chat.import.error.invalid_json', 'Die hochgeladene Datei ist kein gültiges JSON.'),
    ('en', 'chat.import.error.unsupported_format', 'Unrecognized file format. Expected an OxideChat JSON export or ChatGPT conversations.json.'),
    ('de', 'chat.import.error.unsupported_format', 'Unbekanntes Dateiformat. Erwartet wird ein OxideChat-JSON-Export oder ChatGPT conversations.json.'),
    ('en', 'chat.import.error.empty_import', 'No importable conversations with messages were found in the file.'),
    ('de', 'chat.import.error.empty_import', 'Keine importierbaren Unterhaltungen mit Nachrichten in der Datei gefunden.'),
    ('en', 'chat.import.error.too_many_chats', 'The file exceeds the maximum number of chats per import.'),
    ('de', 'chat.import.error.too_many_chats', 'Die Datei überschreitet die maximale Anzahl an Chats pro Import.'),
    ('en', 'chat.import.error.too_many_messages', 'The file exceeds the maximum number of messages per import.'),
    ('de', 'chat.import.error.too_many_messages', 'Die Datei überschreitet die maximale Anzahl an Nachrichten pro Import.'),
    ('en', 'chat.import.error.failed', 'Failed to import chats.'),
    ('de', 'chat.import.error.failed', 'Chats konnten nicht importiert werden.')
ON CONFLICT (language, key_path) DO NOTHING;
