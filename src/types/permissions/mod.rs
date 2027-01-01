macro_rules! permissions {
	($($name:ident = $value:literal),* $(,)?) => {
		pub mod consts {
			$(#[allow(dead_code)] pub const $name: &str = $value;)*
		}

		/// Every permission that can be granted; `permissions` in the database has the same names.
		pub const NAMES: &[&str] = &["admin.*", "admin.developer.*", "settings.*", "settings.profile.view", "settings.profile.edit", $($value),*];

		#[cfg(test)]
		pub const ALL: &[(&str, &str)] = &[$((stringify!($name), $value)),*];
	};
}

/// Every admin permission at once.
pub const FULL_ADMIN: &str = "admin.*";

permissions! {
	ADMIN_USERS_VIEW = "admin.users.view",
	ADMIN_USERS_EDIT = "admin.users.edit",
	ADMIN_TEAMS_VIEW = "admin.teams.view",
	ADMIN_TEAMS_EDIT = "admin.teams.edit",
	ADMIN_BUDGETS_VIEW = "admin.budgets.view",
	ADMIN_BUDGETS_EDIT = "admin.budgets.edit",
	ADMIN_ANALYTICS_VIEW = "admin.analytics.view",
	ADMIN_TOOLS_VIEW = "admin.tools.view",
	ADMIN_TOOLS_EDIT = "admin.tools.edit",
	ADMIN_PROVIDERS_VIEW = "admin.providers.view",
	ADMIN_PROVIDERS_EDIT = "admin.providers.edit",
	ADMIN_CONFIG_VIEW = "admin.config.view",
	ADMIN_CONFIG_EDIT = "admin.config.edit",
	ADMIN_DEVELOPER_VIEW = "admin.developer.view",
	ADMIN_DEVELOPER_KEYS_EDIT = "admin.developer.keys.edit",
	ADMIN_DEVELOPER_LIMITS_EDIT = "admin.developer.limits.edit",
	ADMIN_DEVELOPER_ACCESS_EDIT = "admin.developer.access.edit",
	ADMIN_DEVELOPER_AUDIT_VIEW = "admin.developer.audit.view",
	ADMIN_DEVELOPER_MODELS_EDIT = "admin.developer.models.edit",
	ADMIN_PRESETS_VIEW = "admin.presets.view",
	ADMIN_PRESETS_EDIT = "admin.presets.edit",
	ADMIN_I18N_VIEW = "admin.i18n.view",
	ADMIN_I18N_EDIT = "admin.i18n.edit",
	ADMIN_ROLES_VIEW = "admin.roles.view",
	ADMIN_ROLES_EDIT = "admin.roles.edit",
	ADMIN_RAG_VIEW = "admin.rag.view",
	ADMIN_RAG_EDIT = "admin.rag.edit",
	ADMIN_NOTICES_VIEW = "admin.notices.view",
	ADMIN_NOTICES_EDIT = "admin.notices.edit",
	ADMIN_GUARD_VIEW = "admin.guard.view",
	ADMIN_GUARD_EDIT = "admin.guard.edit",
	ADMIN_GUARD_TEST = "admin.guard.test",
	ADMIN_GUARD_EVENTS_VIEW = "admin.guard.events.view",
	ADMIN_SCIM_EDIT = "admin.scim.edit",
	SETTINGS_APPEARANCE_EDIT = "settings.appearance.edit",
	SETTINGS_KNOWLEDGE_EDIT = "settings.knowledge.edit",
	SETTINGS_PRESETS_EDIT = "settings.presets.edit",
	SETTINGS_SESSIONS_VIEW = "settings.sessions.view",
	SETTINGS_SESSIONS_REVOKE = "settings.sessions.revoke",
}
