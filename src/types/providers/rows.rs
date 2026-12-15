pub(crate) struct ProviderCredentials {
	pub kind: super::ProviderKind,
	pub base_url: String,
	pub paths: sqlx::types::Json<super::ProviderPaths>,
	pub api_key: Option<String>,
	pub extra_headers: Option<serde_json::Value>,
	pub google_auth: bool,
	pub aws_region: Option<String>,
	pub aws_credentials: Option<String>,
}
