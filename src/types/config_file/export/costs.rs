use super::yaml::Fields;
use super::{Exporter, own_name};
use crate::types::Budget;
use crate::types::config_file::costs::ModelField;
use crate::types::config_file::entries::EntityKind;
use crate::types::models::StoredModelSettings;
use uuid::Uuid;

impl Exporter<'_> {
	/// The budgets of the settings pages with their teams. Users are given theirs in the settings pages.
	pub(super) async fn budgets(&mut self) -> Result<Fields, sqlx::Error> {
		let assigned: Vec<(Uuid, Uuid)> = sqlx::query_as("SELECT budget_id, team_id FROM budget_assignments WHERE team_id IS NOT NULL").fetch_all(&mut *self.tx).await?;
		let mut section = Fields::default();
		for budget in Budget::list_shared(&mut *self.tx).await? {
			let Some(key) = self.key(EntityKind::Budget, &budget.id) else {
				continue;
			};
			let teams: Vec<Uuid> = assigned.iter().filter(|(id, _)| *id == budget.id).map(|(_, team)| *team).collect();
			let fields = Fields::default()
				.maybe("name", own_name(&budget.name, &key))
				.maybe("description", budget.description)
				.set("amount", budget.amount.normalize())
				.unless("kind", budget.kind, &"pooled".to_owned())
				.unless("interval", budget.interval, &"monthly".to_owned())
				.unless("reset_strategy", budget.reset_strategy, &"calendar".to_owned())
				.unless("on_exceed", budget.on_exceed, &"block".to_owned())
				.unless("enabled", budget.is_enabled, &true)
				.filled("teams", self.named(&teams, |names, id| names.key(EntityKind::Team, id)));
			section = section.set(key, fields);
		}
		Ok(section)
	}

	/// What someone changed of single models.
	pub(super) async fn models(&mut self) -> Result<Fields, sqlx::Error> {
		let mut models = Fields::default();
		for model in StoredModelSettings::list(&mut *self.tx).await? {
			let skipped = self.skipped.models.get(&model.id).map_or(&[][..], Vec::as_slice);
			let left = |field: ModelField| !skipped.contains(&field);
			let fields = Fields::default()
				.maybe("enabled", (model.disabled_by_admin && left(ModelField::Enabled)).then_some(false))
				.maybe("name", model.own_name().filter(|_| left(ModelField::Name)))
				.maybe("description", model.description.as_deref().filter(|_| left(ModelField::Description)))
				.maybe("system_prompt", model.system_prompt.as_deref().filter(|_| left(ModelField::SystemPrompt)))
				.maybe("parameters", model.parameters().filter(|_| left(ModelField::Parameters)))
				.maybe("price", model.price().map(super::word).filter(|_| left(ModelField::Price)));
			if let Some(name) = self.names.model(&model.id).filter(|_| !fields.is_empty()) {
				models = models.set(name, fields);
			}
		}
		Ok(models.sorted())
	}
}
