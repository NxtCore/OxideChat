pub(crate) struct ProviderCredentials {
	pub base_url: String,
	pub api_key: Option<String>,
	pub extra_headers: Option<serde_json::Value>,
	pub google_auth: bool,
}
