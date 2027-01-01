use super::entries::{ConfigFileEntries, EntityKind};
use super::guardrails::{WantedGuardrail, WantedTargets};
use crate::types::ManagedTargets;
use crate::types::guard::GuardModels;
use sqlx::PgConnection;
use sqlx::types::Json;
use std::collections::HashMap;
use uuid::Uuid;

/// The models of a guardrail and what it applies to, as far as these exist.
#[derive(Debug)]
pub struct ResolvedGuardrailReferences {
	pub key: String,
	pub id: Uuid,
	pub name: String,
	pub models: GuardModels,
	pub targets: ManagedTargets,
	/// The names nothing is known for.
	pub unknown: Vec<String>,
}

/// What a notice applies to, as far as it exists.
#[derive(Debug)]
pub struct ResolvedNoticeTargets {
	pub key: String,
	pub id: Uuid,
	pub title: String,
	pub targets: ManagedTargets,
	/// The names nothing is known for.
	pub unknown: Vec<String>,
}

/// The IDs that the names of targets stand for.
struct KnownNames {
	teams: HashMap<String, Uuid>,
	providers: HashMap<String, Uuid>,
	models: HashMap<String, Uuid>,
	presets: HashMap<String, Uuid>,
}

impl KnownNames {
	/// The targets that are known, and the names nothing is known for.
	fn targets(&self, wanted: &WantedTargets) -> (ManagedTargets, Vec<String>) {
		let mut unknown = Vec::new();
		let mut ids = |names: &[String], known: &HashMap<String, Uuid>| {
			unknown.extend(names.iter().filter(|name| !known.contains_key(*name)).cloned());
			let mut ids: Vec<Uuid> = names.iter().filter_map(|name| known.get(name)).copied().collect();
			ids.sort_unstable();
			ids.dedup();
			ids
		};
		let targets = ManagedTargets {
			everyone: wanted.teams.is_empty(),
			is_scoped: !(wanted.providers.is_empty() && wanted.models.is_empty() && wanted.presets.is_empty()),
			team_ids: ids(&wanted.teams, &self.teams),
			provider_ids: ids(&wanted.providers, &self.providers),
			model_ids: ids(&wanted.models, &self.models),
			preset_ids: ids(&wanted.presets, &self.presets),
		};
		(targets, unknown)
	}
}

impl ConfigFileEntries {
	/// Looks up the models of the guardrails of the file and what these apply to. One that was deleted meanwhile is left
	/// out.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn resolve_guardrails(connection: &mut PgConnection) -> Result<Vec<ResolvedGuardrailReferences>, sqlx::Error> {
		let rows: Vec<(String, Uuid, String, Json<WantedGuardrail>)> = sqlx::query_as(
			"SELECT entry.key, entry.entity_id, r.name, entry.wanted FROM config_file_entries entry JOIN guard_rules r ON r.id = entry.entity_id WHERE entry.kind = 'guardrail' ORDER BY entry.key",
		)
		.fetch_all(&mut *connection)
		.await?;
		let targets: Vec<&WantedTargets> = rows.iter().map(|(_, _, _, wanted)| &wanted.targets).collect();
		let models: Vec<&String> = rows.iter().flat_map(|(_, _, _, wanted)| [&wanted.check].into_iter().chain(&wanted.on_match).chain(&wanted.on_error)).collect();
		let known = Self::known_names(connection, &targets, models, false).await?;
		let guardrails = rows.into_iter().map(|(key, id, name, Json(wanted))| {
			let (targets, unknown_targets) = known.targets(&wanted.targets);
			let model = |name: &Option<String>| name.as_ref().and_then(|name| known.models.get(name)).copied();
			let models = GuardModels {
				check: known.models.get(&wanted.check).copied(),
				on_match: model(&wanted.on_match),
				on_error: model(&wanted.on_error),
			};
			let named = [wanted.check].into_iter().chain(wanted.on_match).chain(wanted.on_error);
			let mut unknown: Vec<String> = named.filter(|name| !known.models.contains_key(name)).collect();
			unknown.dedup();
			unknown.extend(unknown_targets);
			ResolvedGuardrailReferences {
				key,
				id,
				name,
				models,
				targets,
				unknown,
			}
		});
		Ok(guardrails.collect())
	}

	/// Looks up what the notices of the file apply to. One that was deleted meanwhile is left out.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn resolve_notices(connection: &mut PgConnection) -> Result<Vec<ResolvedNoticeTargets>, sqlx::Error> {
		let rows: Vec<(String, Uuid, String, Json<WantedTargets>)> = sqlx::query_as(
			"SELECT entry.key, entry.entity_id, n.title, entry.wanted FROM config_file_entries entry JOIN notices n ON n.id = entry.entity_id WHERE entry.kind = 'notice' ORDER BY entry.key",
		)
		.fetch_all(&mut *connection)
		.await?;
		let targets: Vec<&WantedTargets> = rows.iter().map(|(_, _, _, wanted)| &wanted.0).collect();
		let known = Self::known_names(connection, &targets, Vec::new(), true).await?;
		let notices = rows.into_iter().map(|(key, id, title, Json(wanted))| {
			let (targets, unknown) = known.targets(&wanted);
			ResolvedNoticeTargets {
				key,
				id,
				title,
				targets,
				unknown,
			}
		});
		Ok(notices.collect())
	}

	/// Looks up everything the targets name, and `models` besides.
	async fn known_names<'n>(connection: &mut PgConnection, wanted: &[&'n WantedTargets], mut models: Vec<&'n String>, with_arenas: bool) -> Result<KnownNames, sqlx::Error> {
		let teams: Vec<&String> = wanted.iter().flat_map(|wanted| &wanted.teams).collect();
		let providers: Vec<&String> = wanted.iter().flat_map(|wanted| &wanted.providers).collect();
		let presets: Vec<&String> = wanted.iter().flat_map(|wanted| &wanted.presets).collect();
		models.extend(wanted.iter().flat_map(|wanted| &wanted.models));
		Ok(KnownNames {
			teams: Self::find_teams(&mut *connection, &teams).await?,
			providers: Self::find_providers(&mut *connection, &providers).await?,
			models: Self::find_models(&mut *connection, &models).await?,
			presets: Self::find_presets(connection, &presets, with_arenas).await?,
		})
	}

	/// The shared presets with these names, meant by their key in the file or by their ID. A personal one is never meant.
	async fn find_presets(connection: &mut PgConnection, names: &[&String], with_arenas: bool) -> Result<HashMap<String, Uuid>, sqlx::Error> {
		let rows: Vec<(String, Uuid)> = sqlx::query_as(
			r"
			SELECT DISTINCT named.ref, preset.id
			FROM UNNEST($1::text[]) AS named(ref)
			JOIN LATERAL (
				SELECT p.id
				FROM model_presets p
				LEFT JOIN config_file_entries entry ON entry.kind IN ($3, $4) AND entry.entity_id = p.id
				WHERE p.deleted_at IS NULL AND p.scope <> 'personal' AND ($2 OR p.mode = 'standard') AND (entry.key = named.ref OR p.slug = named.ref)
				ORDER BY entry.key = named.ref DESC NULLS LAST, p.mode = 'standard' DESC, p.created_at
				LIMIT 1
			) preset ON true
			",
		)
		.bind(names)
		.bind(with_arenas)
		.bind(EntityKind::Preset.as_str())
		.bind(EntityKind::Arena.as_str())
		.fetch_all(connection)
		.await?;
		Ok(rows.into_iter().collect())
	}
}
