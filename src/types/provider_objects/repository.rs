use super::{ObjectKeeper, ObjectKind, ProviderJob, ProviderObject};
use crate::types::GatewayAuthContext;
use sqlx::PgPool;
use sqlx::types::Json;
use uuid::Uuid;

/// Days providers keep stored responses; videos go earlier.
const RETENTION_DAYS: i32 = 30;

macro_rules! object_select {
	() => {
		"SELECT o.kind, o.object_id, o.provider_id, p.name AS provider_name, o.job, o.created_at FROM gateway_provider_objects o JOIN providers p ON p.id = o.provider_id"
	};
}

/// The object was made with the calling key ($1), one it was rotated from or to, or with another key of the same user ($2) in the same team ($3).
macro_rules! owned_by_key {
	() => {
		"EXISTS (SELECT 1 FROM gateway_api_keys k WHERE k.id = o.api_key_id AND (k.family_id = (SELECT family_id FROM gateway_api_keys WHERE id = $1) OR (k.user_id = $2 AND k.team_id = $3)))"
	};
}

impl ProviderObject {
	/// Remembers that `provider_id` keeps the object `object_id` for `api_key_id`; one that is known already stays as it is.
	///
	/// # Errors
	///
	/// Returns an error when the row cannot be stored.
	pub async fn insert(pool: &PgPool, (kind, object_id): (ObjectKind, &str), provider_id: &Uuid, api_key_id: &Uuid, job: Option<&ProviderJob>) -> Result<(), sqlx::Error> {
		sqlx::query("INSERT INTO gateway_provider_objects (kind, object_id, provider_id, api_key_id, job) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING")
			.bind(kind)
			.bind(object_id)
			.bind(provider_id)
			.bind(api_key_id)
			.bind(job.map(Json))
			.execute(pool)
			.await?;
		Ok(())
	}

	/// Remembers an object the provider just made. A server that gave its ID out before has replaced the earlier one, so
	/// the row goes to the key that made this one, with its job.
	///
	/// # Errors
	///
	/// Returns an error when the row cannot be stored.
	pub async fn claim(pool: &PgPool, (kind, object_id): (ObjectKind, &str), provider_id: &Uuid, api_key_id: &Uuid, job: Option<&ProviderJob>) -> Result<(), sqlx::Error> {
		sqlx::query(
			"INSERT INTO gateway_provider_objects (kind, object_id, provider_id, api_key_id, job) VALUES ($1, $2, $3, $4, $5)
			 ON CONFLICT (kind, object_id, provider_id) DO UPDATE SET api_key_id = EXCLUDED.api_key_id, job = EXCLUDED.job, created_at = NOW()",
		)
		.bind(kind)
		.bind(object_id)
		.bind(provider_id)
		.bind(api_key_id)
		.bind(job.map(Json))
		.execute(pool)
		.await?;
		Ok(())
	}

	/// The object, when the key may use it.
	///
	/// # Errors
	///
	/// Returns an error when the database cannot be read.
	pub async fn find_for_key(pool: &PgPool, context: &GatewayAuthContext, kind: ObjectKind, object_id: &str) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as(concat!(object_select!(), " WHERE o.kind = $4 AND o.object_id = $5 AND ", owned_by_key!(), " ORDER BY o.created_at DESC LIMIT 1"))
			.bind(context.key_id)
			.bind(context.user_id)
			.bind(context.team_id)
			.bind(kind)
			.bind(object_id)
			.fetch_optional(pool)
			.await
	}

	/// Whose the object is. Unknown objects, such as responses from before they were recorded, are nobody's.
	///
	/// # Errors
	///
	/// Returns an error when the database cannot be read.
	pub async fn keeper(pool: &PgPool, context: &GatewayAuthContext, kind: ObjectKind, object_id: &str) -> Result<ObjectKeeper, sqlx::Error> {
		let rows: Vec<(Option<Uuid>, bool)> = sqlx::query_as(concat!("SELECT o.provider_id, ", owned_by_key!(), " FROM gateway_provider_objects o WHERE o.kind = $4 AND o.object_id = $5 ORDER BY o.created_at DESC"))
			.bind(context.key_id)
			.bind(context.user_id)
			.bind(context.team_id)
			.bind(kind)
			.bind(object_id)
			.fetch_all(pool)
			.await?;
		Ok(match rows.iter().find(|(_, own)| *own) {
			Some((provider_id, _)) => ObjectKeeper::Own(*provider_id),
			None if rows.is_empty() => ObjectKeeper::Unknown,
			None => ObjectKeeper::SomeoneElses,
		})
	}

	/// Whether the usage of the object's job is not recorded yet.
	///
	/// # Errors
	///
	/// Returns an error when the database cannot be read.
	pub async fn is_open(&self, pool: &PgPool) -> Result<bool, sqlx::Error> {
		sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM gateway_provider_objects WHERE kind = $1 AND object_id = $2 AND provider_id = $3 AND job IS NOT NULL)")
			.bind(self.kind)
			.bind(&self.object_id)
			.bind(self.provider_id)
			.fetch_one(pool)
			.await
	}

	/// Every job whose usage is not recorded yet.
	///
	/// # Errors
	///
	/// Returns an error when the database cannot be read.
	pub async fn unfinished(pool: &PgPool) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as(concat!(object_select!(), " WHERE o.job IS NOT NULL ORDER BY o.created_at")).fetch_all(pool).await
	}

	/// The name its provider has now: a job can outlive a rename. `None` when the provider was deleted.
	///
	/// # Errors
	///
	/// Returns an error when the database cannot be read.
	pub async fn current_provider_name(&self, pool: &PgPool) -> Result<Option<String>, sqlx::Error> {
		sqlx::query_scalar("SELECT name FROM providers WHERE id = $1").bind(self.provider_id).fetch_optional(pool).await
	}

	/// Notes that no stream relays the job anymore, so whoever sees it finish records it.
	///
	/// # Errors
	///
	/// Returns an error when the row cannot be updated.
	pub async fn end_relay(&self, pool: &PgPool) -> Result<(), sqlx::Error> {
		sqlx::query(
			"UPDATE gateway_provider_objects SET job = jsonb_set(job, '{relayed}', 'false')
			 WHERE kind = $1 AND object_id = $2 AND provider_id = $3 AND job IS NOT NULL",
		)
		.bind(self.kind)
		.bind(&self.object_id)
		.bind(self.provider_id)
		.execute(pool)
		.await?;
		Ok(())
	}

	/// Takes the object's job, so that its usage is recorded only once whoever saw it finish; `None` when it was taken.
	///
	/// # Errors
	///
	/// Returns an error when the row cannot be updated.
	pub async fn take_job(&self, pool: &PgPool) -> Result<Option<ProviderJob>, sqlx::Error> {
		let job: Option<Json<ProviderJob>> = sqlx::query_scalar(
			"WITH taken AS (SELECT job FROM gateway_provider_objects WHERE kind = $1 AND object_id = $2 AND provider_id = $3 AND job IS NOT NULL FOR UPDATE)
			UPDATE gateway_provider_objects o SET job = NULL FROM taken WHERE o.kind = $1 AND o.object_id = $2 AND o.provider_id = $3 RETURNING taken.job",
		)
		.bind(self.kind)
		.bind(&self.object_id)
		.bind(self.provider_id)
		.fetch_optional(pool)
		.await?;
		Ok(job.map(|Json(job)| job))
	}

	/// Forgets the object, after the provider deleted it.
	///
	/// # Errors
	///
	/// Returns an error when the row cannot be deleted.
	pub async fn delete(&self, pool: &PgPool) -> Result<(), sqlx::Error> {
		sqlx::query("DELETE FROM gateway_provider_objects WHERE kind = $1 AND object_id = $2 AND provider_id = $3")
			.bind(self.kind)
			.bind(&self.object_id)
			.bind(self.provider_id)
			.execute(pool)
			.await?;
		Ok(())
	}

	/// Deletes responses and videos past the time providers keep them. Conversations do not expire.
	///
	/// # Errors
	///
	/// Returns an error when the rows cannot be deleted.
	pub async fn prune(pool: &PgPool) -> Result<u64, sqlx::Error> {
		let deleted = sqlx::query("DELETE FROM gateway_provider_objects WHERE kind <> 'conversation' AND created_at < NOW() - make_interval(days => $1)")
			.bind(RETENTION_DAYS)
			.execute(pool)
			.await?;
		Ok(deleted.rows_affected())
	}
}
