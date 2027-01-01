INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'errors.base_url_missing', 'BASE_URL is not set on the server, so its public address is unknown.'),
    ('de', 'errors.base_url_missing', 'BASE_URL ist auf dem Server nicht gesetzt, daher ist seine öffentliche Adresse unbekannt.'),
    ('en', 'office.manifest.description', 'Chat with AI next to your document.'),
    ('de', 'office.manifest.description', 'Chatte neben deinem Dokument mit KI.'),
    ('en', 'office.sign_in.description', 'Sign in to chat next to your document. A window opens for this.'),
    ('de', 'office.sign_in.description', 'Melde dich an, um neben deinem Dokument zu chatten. Dafür öffnet sich ein Fenster.'),
    ('en', 'office.sign_in.failed', 'The sign-in window could not open. Allow pop-ups for this page and try again.'),
    ('de', 'office.sign_in.failed', 'Das Anmeldefenster konnte nicht geöffnet werden. Erlaube Pop-ups für diese Seite und versuche es erneut.'),
    ('en', 'settings.admin_config.office', 'Microsoft Word add-in'),
    ('de', 'settings.admin_config.office', 'Add-in für Microsoft Word'),
    ('en', 'settings.admin_config.office_hint', 'Shows the chat next to the document in Word. Upload this file in the Microsoft 365 admin center under Integrated apps. This server must be reachable over HTTPS.'),
    ('de', 'settings.admin_config.office_hint', 'Zeigt den Chat in Word neben dem Dokument. Lade diese Datei im Microsoft 365 Admin Center unter „Integrierte Apps“ hoch. Dieser Server muss über HTTPS erreichbar sein.'),
    ('en', 'settings.admin_config.office_download', 'Download manifest'),
    ('de', 'settings.admin_config.office_download', 'Manifest herunterladen')
ON CONFLICT (language, key_path) DO NOTHING;
