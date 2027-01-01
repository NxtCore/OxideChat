use super::yaml::Fields;
use super::{Exporter, own_name};
use crate::types::config_file::entries::EntityKind;
use crate::types::{AdminGatewayModelResponse, GatewayModel};
use uuid::Uuid;

impl Exporter<'_> {
	pub(super) async fn gateway(&mut self) -> Result<Fields, sqlx::Error> {
		let mut models = Fields::default();
		for model in GatewayModel::load_all(&mut self.tx).await? {
			if let Some(key) = self.key(EntityKind::GatewayModel, &model.id) {
				let fields = self.gateway_model(&key, model);
				models = models.set(key, fields);
			}
		}
		let rows: Vec<(String, Uuid)> = sqlx::query_as("SELECT alias, model_id FROM gateway_model_aliases WHERE model_id IS NOT NULL ORDER BY alias")
			.fetch_all(&mut *self.tx)
			.await?;
		let mut aliases = Fields::default();
		for (alias, model_id) in rows.into_iter().filter(|(alias, _)| !self.skipped.aliases.contains(alias)) {
			if let Some(model) = self.names.model(&model_id) {
				aliases = aliases.set(alias, model);
			}
		}
		Ok(Fields::default().filled("models", models.sorted()).filled("aliases", aliases))
	}

	fn gateway_model(&self, key: &str, model: AdminGatewayModelResponse) -> Fields {
		let targets = model.targets.iter().filter_map(|target| {
			let fields = Fields::default()
				.set("model", self.names.model(&target.model_id)?)
				.set("priority", target.priority)
				.unless("weight", target.weight, &1);
			Some(fields)
		});
		Fields::default()
			.maybe("name", own_name(&model.name, key))
			.filled("aliases", model.aliases)
			.unless("enabled", model.enabled, &true)
			.unless("retries", model.retries, &0)
			.maybe("first_chunk_timeout_ms", model.first_chunk_timeout_ms)
			.set("targets", targets.collect::<Vec<_>>())
	}
}
