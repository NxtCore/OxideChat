use super::{GroupChange, GroupFilter, MemberOperation, MemberRef, ScimContext, ScimError, ScimGroupMember, ScimGroupRow};
use crate::logging::AuditLog;
use serde_json::json;
use sqlx::{PgExecutor, PgPool, Postgres, Transaction};
use std::collections::HashSet;
use uuid::Uuid;

/// What to look a group up by; every field that is set must match.
#[derive(Default)]
struct Lookup<'a> {
	id: Option<&'a Uuid>,
	display_name: Option<&'a str>,
	external_id: Option<&'a str>,
}

/// A page of the groups SCIM may see, and how many there are in all.
pub struct ScimGroupPage {
	pub total: i64,
	pub groups: Vec<ScimGroupRow>,
}

/// How a group's members change: who joins and who leaves, and every user the operations add who was not a member before,
/// also when a later operation removes them again.
#[derive(Debug, Default)]
struct MemberDiff {
	added: Vec<Uuid>,
	removed: Vec<Uuid>,
	introduced: Vec<Uuid>,
}

impl MemberDiff {
	fn is_empty(&self) -> bool {
		self.added.is_empty() && self.removed.is_empty()
	}
}

/// A member to add: a user ID, never a group.
fn user_member(member: &MemberRef) -> Result<Uuid, ScimError> {
	if member.group {
		return Err(ScimError::invalid_value("nested_group"));
	}
	Uuid::parse_str(&member.value).map_err(|_| ScimError::invalid_value("unknown_member"))
}

/// Applies the member operations in order to `current` and returns who joins and who leaves. Removing a member that is not in
/// the group changes nothing.
fn diff(current: &[Uuid], operations: &[MemberOperation]) -> Result<MemberDiff, ScimError> {
	let before: HashSet<Uuid> = current.iter().copied().collect();
	let mut members = before.clone();
	let mut introduced = HashSet::new();
	for operation in operations {
		match operation {
			MemberOperation::Replace(list) | MemberOperation::Add(list) => {
				let ids = list.iter().map(user_member).collect::<Result<Vec<_>, _>>()?;
				introduced.extend(ids.iter().copied().filter(|id| !before.contains(id)));
				if matches!(operation, MemberOperation::Replace(_)) {
					members.clear();
				}
				members.extend(ids);
			}
			MemberOperation::Remove(list) => {
				for member in list {
					if let Ok(id) = Uuid::parse_str(&member.value) {
						members.remove(&id);
					}
				}
			}
			MemberOperation::Clear => members.clear(),
		}
	}
	Ok(MemberDiff {
		added: members.difference(&before).copied().collect(),
		removed: before.difference(&members).copied().collect(),
		introduced: introduced.into_iter().collect(),
	})
}

fn unique_group(error: sqlx::Error) -> ScimError {
	if crate::types::is_unique_violation(&error) {
		ScimError::uniqueness("group_exists")
	} else {
		error.into()
	}
}

impl ScimContext {
	/// Groups this token may see, oldest first: teams that SCIM created for the token's sign-in provider and still manages.
	async fn select_groups(&self, executor: impl PgExecutor<'_>, lookup: &Lookup<'_>, limit: i64, offset: i64) -> Result<Vec<ScimGroupRow>, sqlx::Error> {
		sqlx::query_as!(
			ScimGroupRow,
			r#"SELECT t.id, t.name, g.external_id, t.created_at, t.updated_at, COUNT(*) OVER () AS "total!"
			 FROM scim_groups g
			 JOIN teams t ON t.id = g.team_id
			 WHERE g.provider = $1
			   AND ($2::uuid IS NULL OR t.id = $2)
			   AND ($3::text IS NULL OR lower(t.name) = lower($3))
			   AND ($4::text IS NULL OR g.external_id = $4)
			 ORDER BY t.created_at, t.id
			 LIMIT $5 OFFSET $6"#,
			self.provider,
			lookup.id,
			lookup.display_name,
			lookup.external_id,
			limit,
			offset
		)
		.fetch_all(executor)
		.await
	}

	/// A visible group by ID.
	///
	/// # Errors
	/// Returns the database error when the query fails.
	pub async fn find_group(&self, executor: impl PgExecutor<'_>, id: &Uuid) -> Result<Option<ScimGroupRow>, sqlx::Error> {
		let lookup = Lookup {
			id: Some(id),
			..Lookup::default()
		};
		Ok(self.select_groups(executor, &lookup, 1, 0).await?.pop())
	}

	/// One page of the visible groups, `start_index` counted from 1 as SCIM does.
	///
	/// # Errors
	/// Returns the database error when a query fails.
	pub async fn list_groups(&self, pool: &PgPool, filter: Option<&GroupFilter>, start_index: i64, count: i64) -> Result<ScimGroupPage, sqlx::Error> {
		let lookup = match filter {
			Some(GroupFilter::DisplayName(name)) => Lookup {
				display_name: Some(name),
				..Lookup::default()
			},
			Some(GroupFilter::ExternalId(id)) => Lookup {
				external_id: Some(id),
				..Lookup::default()
			},
			None => Lookup::default(),
		};
		let groups = self.select_groups(pool, &lookup, count.max(1), start_index - 1).await?;
		let total = match groups.first() {
			Some(group) => group.total,
			None => self.select_groups(pool, &lookup, 1, 0).await?.first().map_or(0, |group| group.total),
		};
		let groups = if count == 0 { Vec::new() } else { groups };
		Ok(ScimGroupPage { total, groups })
	}

	/// The members of the given teams this token may see (by the rule of [`Self::visible_user_ids`]), oldest account first.
	///
	/// # Errors
	/// Returns the database error when the query fails.
	pub async fn group_members(&self, pool: &PgPool, team_ids: &[Uuid]) -> Result<Vec<ScimGroupMember>, sqlx::Error> {
		sqlx::query_as!(
			ScimGroupMember,
			"SELECT tm.team_id, u.id AS user_id, u.username FROM team_members tm JOIN users u ON u.id = tm.user_id
			 WHERE tm.team_id = ANY($1) AND u.password_hash IS NULL
			   AND (EXISTS (SELECT 1 FROM scim_users su WHERE su.user_id = u.id AND su.provider = $2)
			     OR EXISTS (SELECT 1 FROM user_identities ui WHERE ui.user_id = u.id AND ui.provider = $2))
			 ORDER BY u.created_at, u.id",
			team_ids,
			self.provider
		)
		.fetch_all(pool)
		.await
	}

	/// Creates a team for a pushed group, marked as managed by this token's sign-in provider, with its members in one transaction.
	///
	/// # Errors
	/// Returns `uniqueness` (`group_exists`) when this provider already pushed a group with the name or `externalId`, and
	/// (`team_exists`) when a team SCIM does not manage has the name, since it is never merged silently; `invalidValue` when a
	/// member is unknown or a group. Nothing is stored then.
	pub async fn create_group(&self, pool: &PgPool, change: &GroupChange) -> Result<ScimGroupRow, ScimError> {
		let name = change.display_name.as_deref().ok_or(ScimError::invalid_value("display_name_required"))?;
		let external_id = change.external_id.as_ref().and_then(Option::as_deref);
		let mut tx = pool.begin().await?;
		self.check_name_free(&mut tx, name, None).await?;
		self.check_external_id_free(&mut tx, external_id, None).await?;
		let team_id = sqlx::query_scalar!("INSERT INTO teams (name) VALUES ($1) RETURNING id", name)
			.fetch_one(&mut *tx)
			.await
			.map_err(unique_group)?;
		sqlx::query!(
			"INSERT INTO scim_groups (team_id, provider, external_id) VALUES ($1, $2, $3)",
			team_id,
			self.provider,
			external_id
		)
		.execute(&mut *tx)
		.await
		.map_err(unique_group)?;
		let members = self.apply_members(&mut tx, &team_id, &change.members).await?;
		self.audit_group(&mut tx, "scim_group_created", &team_id, (change, &members)).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_access();
		self.find_group(pool, &team_id).await?.ok_or(ScimError::internal())
	}

	/// Applies `change` to a visible group in one transaction (replace and patch): renames the team, changes its `externalId`
	/// and its members, keeps the team roles of members who stay, and bumps `meta.lastModified` even when nothing differs.
	///
	/// # Errors
	/// Returns `not_found` for a group this token may not see, `uniqueness` for a taken name or `externalId`, and `invalidValue`
	/// when a member is unknown or a group; nothing is changed then.
	pub async fn update_group(&self, pool: &PgPool, id: &Uuid, change: &GroupChange, event: &str) -> Result<ScimGroupRow, ScimError> {
		let mut tx = pool.begin().await?;
		sqlx::query!("SELECT id FROM teams WHERE id = $1 FOR UPDATE", id).fetch_optional(&mut *tx).await?;
		let group = self.find_group(&mut *tx, id).await?.ok_or(ScimError::not_found())?;
		self.apply_fields(&mut tx, &group, change).await?;
		let members = self.apply_members(&mut tx, id, &change.members).await?;
		sqlx::query!("UPDATE teams SET updated_at = NOW() WHERE id = $1", id).execute(&mut *tx).await?;
		self.audit_group(&mut tx, event, id, (change, &members)).await?;
		tx.commit().await?;
		if !members.is_empty() {
			crate::types::gateway::cache::invalidate_access();
		}
		self.find_group(pool, id).await?.ok_or(ScimError::not_found())
	}

	/// Renames the team and changes the group's `externalId` when the request sets them.
	async fn apply_fields(&self, tx: &mut Transaction<'_, Postgres>, group: &ScimGroupRow, change: &GroupChange) -> Result<(), ScimError> {
		if let Some(name) = change.display_name.as_deref().filter(|name| *name != group.name) {
			self.check_name_free(tx, name, Some(&group.id)).await?;
			sqlx::query!("UPDATE teams SET name = $2 WHERE id = $1", group.id, name)
				.execute(&mut **tx)
				.await
				.map_err(unique_group)?;
		}
		if let Some(external_id) = &change.external_id {
			self.check_external_id_free(tx, external_id.as_deref(), Some(&group.id)).await?;
			sqlx::query!("UPDATE scim_groups SET external_id = $2 WHERE team_id = $1", group.id, external_id.as_deref())
				.execute(&mut **tx)
				.await
				.map_err(unique_group)?;
		}
		Ok(())
	}

	/// Unlinks a deleted group: the team becomes a normal team again and keeps its members, budgets, model access and keys.
	///
	/// # Errors
	/// Returns `not_found` for a group this token may not see.
	pub async fn delete_group(&self, pool: &PgPool, id: &Uuid) -> Result<(), ScimError> {
		let mut tx = pool.begin().await?;
		sqlx::query!("SELECT id FROM teams WHERE id = $1 FOR UPDATE", id).fetch_optional(&mut *tx).await?;
		let unlinked = sqlx::query_scalar!("DELETE FROM scim_groups WHERE team_id = $1 AND provider = $2 RETURNING team_id", id, self.provider)
			.fetch_optional(&mut *tx)
			.await?;
		if unlinked.is_none() {
			return Err(ScimError::not_found());
		}
		sqlx::query!("UPDATE teams SET updated_at = NOW() WHERE id = $1", id).execute(&mut *tx).await?;
		self.audit_group(&mut tx, "scim_group_deleted", id, (&GroupChange::default(), &MemberDiff::default())).await?;
		tx.commit().await?;
		Ok(())
	}

	/// Refuses a name another team uses (case-insensitively): this provider's group, or a team SCIM does not manage. Holds a lock
	/// on the name until the transaction ends, so two requests for the same name cannot both pass.
	async fn check_name_free(&self, tx: &mut Transaction<'_, Postgres>, name: &str, except: Option<&Uuid>) -> Result<(), ScimError> {
		sqlx::query!(r#"SELECT 1 AS "locked!" FROM pg_advisory_xact_lock(hashtext('scim_group_name:' || lower($1)))"#, name)
			.fetch_one(&mut **tx)
			.await?;
		let clash = sqlx::query!(
			r#"SELECT g.provider AS "provider?" FROM teams t LEFT JOIN scim_groups g ON g.team_id = t.id
			 WHERE lower(t.name) = lower($1) AND ($2::uuid IS NULL OR t.id <> $2) LIMIT 1"#,
			name,
			except
		)
		.fetch_optional(&mut **tx)
		.await?;
		match clash {
			None => Ok(()),
			Some(row) if row.provider.as_deref() == Some(self.provider.as_str()) => Err(ScimError::uniqueness("group_exists")),
			Some(_) => Err(ScimError::uniqueness("team_exists")),
		}
	}

	async fn check_external_id_free(&self, tx: &mut Transaction<'_, Postgres>, external_id: Option<&str>, except: Option<&Uuid>) -> Result<(), ScimError> {
		let Some(external_id) = external_id else {
			return Ok(());
		};
		let taken = sqlx::query_scalar!(
			r#"SELECT EXISTS (SELECT 1 FROM scim_groups WHERE provider = $1 AND external_id = $2 AND ($3::uuid IS NULL OR team_id <> $3)) AS "taken!""#,
			self.provider,
			external_id,
			except
		)
		.fetch_one(&mut **tx)
		.await?;
		if taken { Err(ScimError::uniqueness("group_exists")) } else { Ok(()) }
	}

	/// Works out who joins and leaves, checks that everyone who joins is a user this token may see and not a team, and writes
	/// the change; members who stay keep their team role.
	async fn apply_members(&self, tx: &mut Transaction<'_, Postgres>, team_id: &Uuid, operations: &[MemberOperation]) -> Result<MemberDiff, ScimError> {
		if operations.is_empty() {
			return Ok(MemberDiff::default());
		}
		let current = sqlx::query_scalar!("SELECT user_id FROM team_members WHERE team_id = $1", team_id)
			.fetch_all(&mut **tx)
			.await?;
		let diff = diff(&current, operations)?;
		if !diff.introduced.is_empty() {
			let teams = sqlx::query_scalar!(r#"SELECT EXISTS (SELECT 1 FROM teams WHERE id = ANY($1)) AS "any!""#, &diff.introduced)
				.fetch_one(&mut **tx)
				.await?;
			if teams {
				return Err(ScimError::invalid_value("nested_group"));
			}
			if self.visible_user_ids(&mut **tx, &diff.introduced).await?.len() != diff.introduced.len() {
				return Err(ScimError::invalid_value("unknown_member"));
			}
		}
		sqlx::query!("DELETE FROM team_members WHERE team_id = $1 AND user_id = ANY($2)", team_id, &diff.removed)
			.execute(&mut **tx)
			.await?;
		sqlx::query!(
			"INSERT INTO team_members (team_id, user_id) SELECT $1, user_id FROM unnest($2::uuid[]) AS user_id ON CONFLICT DO NOTHING",
			team_id,
			&diff.added
		)
		.execute(&mut **tx)
		.await?;
		Ok(diff)
	}

	async fn audit_group(&self, tx: &mut Transaction<'_, Postgres>, event: &str, team_id: &Uuid, (change, members): (&GroupChange, &MemberDiff)) -> Result<(), sqlx::Error> {
		let fields: Vec<&str> = [
			("displayName", change.display_name.is_some()),
			("externalId", change.external_id.is_some()),
			("members", !change.members.is_empty()),
		]
		.into_iter()
		.filter_map(|(name, set)| set.then_some(name))
		.collect();
		let metadata = json!({
			"scim_token_id": self.token_id,
			"scim_token_name": self.token_name,
			"provider": self.provider,
			"fields": fields,
			"display_name": change.display_name,
			"members": { "added": members.added, "removed": members.removed },
		});
		AuditLog::write_without_actor(tx, event, crate::types::AUDIT_TEAM_TARGET, team_id, &metadata).await
	}
}
