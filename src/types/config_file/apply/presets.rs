use super::{Applied, ApplyError, Changes, ReferenceChanges, audit, lock};
use crate::types::config_file::check::{ResolvedConfig, ResolvedPreset};
use crate::types::config_file::entries::{ConfigFileEntries, EntityKind, ManagedEntity, Wanted};
use crate::types::config_file::matcher::Matcher;
use crate::types::{Preset, PresetError, SavePresetRequest, StoredPreset, Team};
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::BTreeMap;
use uuid::Uuid;

/// An entry of the file with what is stored for it, which was managed by the settings pages until now when the flag is set.
struct Entry<'a> {
	kind: EntityKind,
	key: &'a str,
	wanted: &'a ResolvedPreset,
	stored: Option<(&'a StoredPreset, bool)>,
}

impl ResolvedConfig {
	/// Creates and updates the presets and arenas of the file and disables those that left it; their models and tools
	/// follow in [`store_references`], once their entries exist. `entities` are the entries stored so far.
	pub(super) async fn apply_presets(&self, tx: &mut Transaction<'_, Postgres>, entities: &[ManagedEntity], applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let (arenas, presets): (Vec<StoredPreset>, Vec<StoredPreset>) = Preset::lock_shared(tx).await?.into_iter().partition(|stored| stored.preset.is_arena());
		let teams = self.known_teams(tx, entities).await?;
		let mut changes = BTreeMap::from([(EntityKind::Preset, Changes::default()), (EntityKind::Arena, Changes::default())]);
		let mut entries = Vec::with_capacity(self.presets.len() + self.arenas.len());
		for (kind, wanted, stored) in [(EntityKind::Preset, &self.presets, &presets), (EntityKind::Arena, &self.arenas, &arenas)] {
			let mut matcher = Matcher::new(tx, kind, stored, wanted).await?;
			entries.extend(wanted.iter().map(|(key, wanted)| Entry {
				kind,
				key,
				wanted,
				stored: matcher.find(key, &wanted.preset.slug),
			}));
			for removed in matcher.removed() {
				Preset::disable(tx, &removed.preset.id).await?;
				changes.entry(kind).or_default().removed.push(removed.preset.name.clone());
			}
		}
		let (entries, homeless): (Vec<_>, Vec<_>) = entries.into_iter().map(|entry| (home(&entry, &teams), entry)).partition(|(home, _)| home.is_some());
		for (_, entry) in homeless {
			applied.notes.push(turn_off(tx, &entry, changes.entry(entry.kind).or_default()).await?);
		}
		let renamed = entries.iter().filter_map(|(_, entry)| entry.stored.filter(|(stored, _)| stored.preset.slug != entry.wanted.preset.slug));
		let renamed: Vec<Uuid> = renamed.map(|(stored, _)| stored.preset.id).collect();
		Preset::free_slugs(tx, &renamed).await?;

		let mut stored = Vec::with_capacity(entries.len());
		for (home, entry) in entries {
			let changes = changes.entry(entry.kind).or_default();
			stored.push(store(tx, &entry, home.unwrap_or_default(), changes).await?);
		}
		for (kind, changes) in changes {
			applied.add(kind, changes);
		}
		Ok(stored)
	}

	/// The teams that presets and arenas name, by that name. A team is meant by its key in the file, or by its name.
	async fn known_teams(&self, tx: &mut Transaction<'_, Postgres>, entities: &[ManagedEntity]) -> Result<BTreeMap<String, Uuid>, sqlx::Error> {
		let names = self.presets.values().chain(self.arenas.values()).flat_map(|preset| preset.teams.iter().flatten());
		let mut teams = BTreeMap::new();
		for name in names {
			if teams.contains_key(name) {
				continue;
			}
			let in_file = entities.iter().find(|entity| entity.kind == EntityKind::Team && entity.key == *name).map(|entity| entity.id);
			let id = match in_file {
				Some(id) => Some(id),
				None => Team::id_by_name(&mut **tx, name).await?,
			};
			teams.extend(id.map(|id| (name.clone(), id)));
		}
		Ok(teams)
	}
}

/// The team the preset belongs to, which is none when everyone can use it, and the other teams that can use it. `None`
/// when no team of it exists.
fn home(entry: &Entry<'_>, teams: &BTreeMap<String, Uuid>) -> Option<(Option<Uuid>, Vec<Uuid>)> {
	let Some(names) = &entry.wanted.teams else {
		return Some((None, Vec::new()));
	};
	let mut known: Vec<Uuid> = names.iter().filter_map(|name| teams.get(name)).copied().collect();
	let first = *known.first()?;
	known.retain(|team| *team != first);
	known.sort_unstable();
	known.dedup();
	Some((Some(first), known))
}

/// Turns off what is stored for an entry of which no team exists, since those who can use it now may not be meant, and
/// returns a note about it.
async fn turn_off(tx: &mut Transaction<'_, Postgres>, entry: &Entry<'_>, changes: &mut Changes) -> Result<String, sqlx::Error> {
	let action = match entry.stored {
		Some((stored, _)) => {
			Preset::disable(tx, &stored.preset.id).await?;
			changes.removed.push(stored.preset.name.clone());
			"turned off"
		}
		None => "not created",
	};
	Ok(format!(
		"`{}.{}` was {action}, because none of its teams exists. Create one and restart the server.",
		entry.kind.section(),
		entry.key
	))
}

async fn store(
	tx: &mut Transaction<'_, Postgres>,
	entry: &Entry<'_>,
	(team_id, viewers): (Option<Uuid>, Vec<Uuid>),
	changes: &mut Changes,
) -> Result<ManagedEntity, ApplyError> {
	let known = entry.stored.map(|(stored, _)| stored);
	let mut wanted = SavePresetRequest {
		team_id,
		..entry.wanted.preset.clone()
	};
	if let Some(known) = known {
		wanted = wanted.with_references_of(&known.preset);
	}
	changes.adopt(&wanted.name, entry.stored.is_some_and(|(_, adopted)| adopted));
	let id = match known {
		Some(known) if known.matches(&wanted, &viewers) => known.preset.id,
		_ => {
			let list = if known.is_some() { &mut changes.updated } else { &mut changes.created };
			list.push(wanted.name.clone());
			let stored = Preset::store_managed(tx, known.map(|known| &known.preset.id), &wanted, &viewers).await;
			stored.map_err(|error| store_error(entry, error))?
		}
	};
	Ok(ManagedEntity {
		wanted: Some(Wanted::Preset(entry.wanted.wanted.clone())),
		..ManagedEntity::new(entry.kind, entry.key, id)
	})
}

fn store_error(entry: &Entry<'_>, error: PresetError) -> ApplyError {
	match error {
		PresetError::SlugTaken => ApplyError::PresetSlug {
			section: entry.kind.section(),
			key: entry.key.to_owned(),
			slug: entry.wanted.preset.slug.clone(),
		},
		error => ApplyError::entry(entry.kind, entry.key, error),
	}
}

/// Gives the presets and arenas of the file the models and tools they name, as far as these exist. A model that does not
/// leaves the stored one in place.
pub(super) async fn store_references(tx: &mut Transaction<'_, Postgres>) -> Result<BTreeMap<EntityKind, ReferenceChanges>, sqlx::Error> {
	let mut result: BTreeMap<EntityKind, ReferenceChanges> = BTreeMap::new();
	for preset in ConfigFileEntries::resolve_presets(tx).await? {
		let changes = result.entry(preset.kind).or_default();
		let place = format!("{}.{}", preset.kind.section(), preset.key);
		if Preset::store_managed_references(tx, &preset.id, &preset.known).await? {
			changes.changed.push(preset.name);
		}
		let notes = preset.unknown_server_tools.iter().map(|tool| format!("`{tool}` ({place}) is not known yet. It is looked up again when its MCP server answers."));
		changes.notes.extend(notes);
		changes.unknown.extend(preset.unknown.into_iter().map(|name| (place.clone(), name)));
	}
	Ok(result)
}

/// Looks up the tools of the presets of the file again, after an MCP server told which ones it has.
///
/// # Errors
/// Returns a database error when a read or write fails.
pub async fn refresh_presets(pool: &PgPool) -> Result<(), sqlx::Error> {
	let mut tx = pool.begin().await?;
	lock(&mut tx).await?;
	let changes = updated(store_references(&mut tx).await?);
	audit(&mut tx, &BTreeMap::new(), &changes).await?;
	tx.commit().await
}

/// The presets and arenas that [`store_references`] changed.
pub(super) fn updated(references: BTreeMap<EntityKind, ReferenceChanges>) -> BTreeMap<EntityKind, Changes> {
	let changed = references.into_iter().filter(|(_, references)| !references.changed.is_empty());
	let changes = changed.map(|(kind, references)| {
		let changes = Changes {
			updated: references.changed,
			..Changes::default()
		};
		(kind, changes)
	});
	changes.collect()
}
