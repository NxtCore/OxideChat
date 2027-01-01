-- The configuration file also manages the connections and knowledge bases of the knowledge settings.
ALTER TABLE config_file_entries
    DROP CONSTRAINT config_file_entries_kind_check,
    ADD CONSTRAINT config_file_entries_kind_check CHECK (kind IN ('setting', 'provider', 'sign_in', 'role', 'team', 'budget', 'model', 'gateway_model', 'gateway_alias', 'tool', 'mcp_server', 'knowledge_connection', 'knowledge_base', 'preset', 'arena', 'guardrail', 'notice', 'scim_token', 'translation'));

INSERT INTO i18n_translations (language, key_path, value) VALUES
    ('en', 'settings.config_file.knowledge_base_hint', 'This knowledge base comes from the configuration file of the server. Change it there and restart OxideChat. You can still test the search here.'),
    ('de', 'settings.config_file.knowledge_base_hint', 'Diese Wissensdatenbank stammt aus der Konfigurationsdatei des Servers. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat. Die Suche testen können Sie weiterhin hier.'),
    ('en', 'settings.config_file.knowledge_sharing_hint', 'The configuration file of the server sets who can use this knowledge base. Change it there and restart OxideChat.'),
    ('de', 'settings.config_file.knowledge_sharing_hint', 'Die Konfigurationsdatei des Servers legt fest, wer diese Wissensdatenbank nutzen kann. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat.'),
    ('en', 'settings.config_file.knowledge_models_hint', 'The configuration file of the server sets which models may read this knowledge base. Change it there and restart OxideChat.'),
    ('de', 'settings.config_file.knowledge_models_hint', 'Die Konfigurationsdatei des Servers legt fest, welche Modelle diese Wissensdatenbank lesen dürfen. Änderungen sind nur dort möglich und gelten nach einem Neustart von OxideChat.'),
    ('en', 'knowledge.models.not_known', 'None of the providers and models in the configuration file exists yet, so no model may see the content. They are looked up again after every model sync.'),
    ('de', 'knowledge.models.not_known', 'Noch gibt es keinen der Anbieter und keines der Modelle aus der Konfigurationsdatei, daher darf kein Modell den Inhalt sehen. Nach jedem Modellabgleich wird erneut danach gesucht.')
ON CONFLICT (language, key_path) DO NOTHING;
