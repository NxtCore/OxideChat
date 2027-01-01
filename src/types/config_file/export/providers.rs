use super::yaml::{Fields, Node};
use super::{Exporter, own_name, word};
use crate::types::config_file::entries::EntityKind;
use crate::types::providers::{FixedModel, Provider};

impl Exporter<'_> {
	pub(super) async fn providers(&mut self) -> Result<Fields, sqlx::Error> {
		let providers: Vec<Provider> = sqlx::query_as("SELECT * FROM providers WHERE owner_id IS NULL ORDER BY created_at, id").fetch_all(&mut *self.tx).await?;
		let mut section = Fields::default();
		for provider in providers {
			if let Some(key) = self.key(EntityKind::Provider, &provider.id) {
				let fields = self.provider(&key, &provider);
				section = section.set(key, fields);
			}
		}
		Ok(section)
	}

	fn provider(&mut self, key: &str, provider: &Provider) -> Fields {
		let models = provider.models.as_ref().map(|models| models.iter().map(fixed_model).collect::<Vec<_>>());
		let aws = provider.aws_credentials.as_ref().and(provider.aws_region.as_deref());
		let aws = aws.map(|region| {
			Fields::default()
				.set("region", region)
				.set("access_key_id", self.secret(key, "access_key_id"))
				.set("secret_access_key", self.secret(key, "secret_access_key"))
		});
		let api_key = provider.api_key.as_ref().filter(|_| aws.is_none()).map(|_| self.secret(key, "api_key"));
		Fields::default()
			.set("kind", word(&provider.kind))
			.maybe("name", own_name(&provider.name, key))
			.set("base_url", self.address(key, "base_url", &provider.base_url))
			.maybe("api_key", api_key)
			.maybe("aws", aws)
			.filled("extra_headers", self.headers(key, &provider.extra_headers.0))
			.unless("enabled", provider.is_enabled, &true)
			.maybe("reported_cost", provider.reported_cost.as_ref().map(word))
			.filled("protocols", word(&provider.protocols))
			.filled("paths", word(&provider.paths))
			.maybe("chat_protocol", provider.chat_protocol.map(word))
			.maybe("vendor", provider.vendor.as_deref())
			.unless("google_auth", provider.google_auth, &false)
			.maybe("region", provider.region.as_deref())
			.maybe("models", models)
	}
}

fn fixed_model(model: &FixedModel) -> Node {
	Fields::default()
		.set("id", model.id.as_str())
		.maybe("alias", model.alias.as_deref())
		.filled("capabilities", word(&model.capabilities))
		.filled("input_modalities", word(&model.input_modalities))
		.filled("output_modalities", word(&model.output_modalities))
		.maybe("chat_protocol", model.chat_protocol.map(word))
		.into()
}
