//! Gateway checks: clients resend their whole conversation with every request, so each message is checked once per
//! key and rule version, and what was found is kept in `guard_verdicts` for a day under the message hashes of
//! [`crate::types::conversation`] (hashes and scores, never text).

use super::classifier::{Billing, Classifier, Strategy, Verdict};
use super::evaluate::{CheckOutcome, combine, invalid, strongest};
use super::events::{REASON_MAX_CHARS, clip};
use super::{GuardCheck, GuardPrompt, GuardRule, GuardRuleResult};
use crate::types::JobState;
use crate::types::conversation::{MessageHash, message_hash, prefix_hashes};
use crate::types::flow::MAX_CONTEXT_MESSAGES;
use chrono::Utc;
use futures_util::future::join_all;
use futures_util::{StreamExt, stream};
use sqlx::{PgPool, Postgres, QueryBuilder};
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};
use uuid::Uuid;

/// The most bundles one rule checks on a request; a longer conversation counts as a failed check.
const MAX_BUNDLES: usize = 32;
const PARALLEL_BUNDLES: usize = 8;
/// How long a stored verdict is reused.
const VERDICT_HOURS: i64 = 24;
const STORE_CHUNK_ROWS: usize = 1000;

type Stored = HashMap<(Uuid, i32, MessageHash), GuardVerdict>;

/// `indices` grouped in order into bundles of at most `limit` bytes of text; a longer message is a bundle of its own.
/// A bundle never skips a message, so the messages it leaves out (already passed) stay its context.
#[must_use]
pub fn bundle(units: &[String], indices: &[usize], limit: usize) -> Vec<Vec<usize>> {
	let mut bundles: Vec<Vec<usize>> = Vec::new();
	let mut size = 0;
	for &index in indices {
		let bytes = units[index].len() + 2;
		match bundles.last_mut() {
			Some(last) if size + bytes <= limit && last.last().is_some_and(|previous| previous + 1 == index) => {
				last.push(index);
				size += bytes;
			}
			_ => {
				bundles.push(vec![index]);
				size = bytes;
			}
		}
	}
	bundles
}

/// What a rule found on one message, or on a bundle of messages that matched: a pass is stored per message, a match
/// only for its bundle, since it is not known which of its messages matched.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct GuardVerdict {
	pub rule_id: Uuid,
	pub rule_version: i32,
	pub hash: Vec<u8>,
	pub matched: bool,
	pub score: Option<f64>,
	pub label: Option<String>,
	pub reason: Option<String>,
}

impl GuardVerdict {
	/// The key's unexpired verdicts of `rule_ids` stored under any of `hashes`.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn load(pool: &PgPool, key_id: &Uuid, rule_ids: &[Uuid], hashes: &[Vec<u8>]) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as!(
			Self,
			"SELECT rule_id, rule_version, hash, matched, score, label, reason FROM guard_verdicts
			 WHERE api_key_id = $1 AND rule_id = ANY($2) AND hash = ANY($3) AND expires_at > NOW()",
			key_id,
			rule_ids,
			hashes
		)
		.fetch_all(pool)
		.await
	}

	/// Stores `verdicts` for the key, replacing earlier ones under the same hash, for [`VERDICT_HOURS`]. Repeated
	/// messages give the same verdict twice, which one insert may not write twice, so only the first is kept.
	///
	/// # Errors
	///
	/// Returns the database error when the rows cannot be stored.
	pub async fn store(pool: &PgPool, key_id: &Uuid, verdicts: &[Self]) -> Result<(), sqlx::Error> {
		let expires_at = Utc::now() + chrono::Duration::hours(VERDICT_HOURS);
		let mut seen = HashSet::new();
		let verdicts: Vec<&Self> = verdicts.iter().filter(|verdict| seen.insert((verdict.rule_id, verdict.rule_version, verdict.hash.as_slice()))).collect();
		for chunk in verdicts.chunks(STORE_CHUNK_ROWS) {
			let mut query: QueryBuilder<Postgres> =
				QueryBuilder::new("INSERT INTO guard_verdicts (api_key_id, rule_id, rule_version, hash, matched, score, label, reason, expires_at) ");
			query.push_values(chunk, |mut row, verdict| {
				row.push_bind(key_id)
					.push_bind(verdict.rule_id)
					.push_bind(verdict.rule_version)
					.push_bind(&verdict.hash)
					.push_bind(verdict.matched)
					.push_bind(verdict.score)
					.push_bind(&verdict.label)
					.push_bind(&verdict.reason)
					.push_bind(expires_at);
			});
			query.push(
				" ON CONFLICT (api_key_id, rule_id, rule_version, hash) DO UPDATE SET matched = EXCLUDED.matched, score = EXCLUDED.score,
				  label = EXCLUDED.label, reason = EXCLUDED.reason, expires_at = EXCLUDED.expires_at",
			);
			query.build().execute(pool).await?;
		}
		Ok(())
	}

	/// Deletes expired verdicts.
	///
	/// # Errors
	///
	/// Returns the database error when the delete fails.
	pub async fn prune(pool: &PgPool) -> Result<u64, sqlx::Error> {
		Ok(sqlx::query!("DELETE FROM guard_verdicts WHERE expires_at <= NOW()").execute(pool).await?.rows_affected())
	}
}

/// Checks a gateway request's messages with every rule in parallel; results are in the order of `rules`, `None` for a
/// rule with nothing new to check. With `key_id`, verdicts are reused and stored for that key; without one (tests),
/// every message is checked.
pub async fn evaluate_gateway(state: &JobState, rules: &[GuardRule], units: &[String], billing: &Billing<'_>, key_id: Option<Uuid>) -> Vec<Option<GuardRuleResult>> {
	let plans: Vec<RulePlan<'_>> = rules.iter().map(|rule| RulePlan::new(rule, units)).collect();
	let stored = match key_id {
		Some(key_id) => load_stored(&state.db, &key_id, &plans).await,
		None => Stored::new(),
	};
	let runs = join_all(plans.iter().map(|plan| plan.run(state, units, &stored, billing))).await;
	let (results, verdicts): (Vec<_>, Vec<_>) = runs.into_iter().unzip();
	let verdicts: Vec<GuardVerdict> = verdicts.into_iter().flatten().collect();
	if let Some(key_id) = key_id.filter(|_| !verdicts.is_empty())
		&& let Err(error) = GuardVerdict::store(&state.db, &key_id, &verdicts).await
	{
		tracing::error!(%error, "failed to store guard verdicts");
	}
	results
}

/// The stored verdicts the rules may reuse: one query for the messages, one for bundles of several. Failures are
/// logged and checked again, never skipped.
async fn load_stored(pool: &PgPool, key_id: &Uuid, plans: &[RulePlan<'_>]) -> Stored {
	let rule_ids: Vec<Uuid> = plans.iter().map(|plan| plan.rule.id).collect();
	let mut stored = Stored::new();
	let messages: Vec<Vec<u8>> = plans.iter().flat_map(|plan| plan.hashes.iter().map(|hash| hash.to_vec())).collect();
	extend(&mut stored, GuardVerdict::load(pool, key_id, &rule_ids, &messages).await);
	let bundles: Vec<Vec<u8>> = plans
		.iter()
		.flat_map(|plan| plan.chains(&plan.unchecked(&stored)).into_iter().skip(1))
		.map(|hash| hash.to_vec())
		.collect();
	if !bundles.is_empty() {
		extend(&mut stored, GuardVerdict::load(pool, key_id, &rule_ids, &bundles).await);
	}
	stored
}

fn extend(stored: &mut Stored, loaded: Result<Vec<GuardVerdict>, sqlx::Error>) {
	match loaded {
		Ok(verdicts) => stored.extend(verdicts.into_iter().filter_map(|verdict| {
			let hash = MessageHash::try_from(verdict.hash.as_slice()).ok()?;
			Some(((verdict.rule_id, verdict.rule_version, hash), verdict))
		})),
		Err(error) => tracing::error!(%error, "failed to load guard verdicts"),
	}
}

/// One rule on one request: its check and the hash of every message, which differs per rule with its context.
struct RulePlan<'a> {
	rule: &'a GuardRule,
	check: Option<GuardCheck<'a>>,
	hashes: Vec<MessageHash>,
}

/// The messages of one bundle and what the check model said about them.
type BundleOutcome = (Vec<usize>, CheckOutcome);

impl<'a> RulePlan<'a> {
	fn new(rule: &'a GuardRule, units: &[String]) -> Self {
		let check = rule.check().ok();
		let hashes = check
			.as_ref()
			.map(|check| (0..units.len()).map(|index| message_hash(units, index, check.context_messages)).collect())
			.unwrap_or_default();
		Self { rule, check, hashes }
	}

	fn stored<'s>(&self, stored: &'s Stored, hash: &MessageHash) -> Option<&'s GuardVerdict> {
		stored.get(&(self.rule.id, self.rule.version, *hash))
	}

	/// The messages without a stored pass.
	fn unchecked(&self, stored: &Stored) -> Vec<usize> {
		(0..self.hashes.len())
			.filter(|index| !self.stored(stored, &self.hashes[*index]).is_some_and(|verdict| !verdict.matched))
			.collect()
	}

	/// The hash of every bundle that starts at the first of `indices`.
	fn chains(&self, indices: &[usize]) -> Vec<MessageHash> {
		prefix_hashes(indices.iter().map(|index| &self.hashes[*index]))
	}

	async fn run(&self, state: &JobState, units: &[String], stored: &Stored, billing: &Billing<'_>) -> (Option<GuardRuleResult>, Vec<GuardVerdict>) {
		let Some(check) = &self.check else {
			return (
				Some(GuardRuleResult {
					event_id: Uuid::new_v4(),
					..invalid(self.rule)
				}),
				Vec::new(),
			);
		};
		let unchecked = self.unchecked(stored);
		if unchecked.is_empty() {
			return (None, Vec::new());
		}
		if let Some(hit) = self.chains(&unchecked).iter().find_map(|hash| self.stored(stored, hash).filter(|verdict| verdict.matched)) {
			return (Some(self.cached(check, hit)), Vec::new());
		}
		let started = Instant::now();
		let event_id = Uuid::new_v4();
		let billing = Billing {
			event_id: Some(event_id),
			..*billing
		};
		let timeout = Duration::from_millis(u64::try_from(check.timeout_ms).unwrap_or(3000));
		let checked = tokio::time::timeout(timeout, check_bundles(state, billing, check, units, &unchecked)).await.ok();
		let latency_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
		let outcome = checked.as_ref().map(|checked| match checked {
			Ok(bundles) => strongest(bundles.iter().map(|(_, outcome)| outcome), check.threshold),
			Err(error) => Err(error.clone()),
		});
		let verdicts = checked.and_then(Result::ok).map(|bundles| self.verdicts(check, &bundles)).unwrap_or_default();
		let result = GuardRuleResult {
			event_id,
			..combine(self.rule, check, outcome, latency_ms)
		};
		(Some(result), verdicts)
	}

	/// The result of a match stored on an earlier request: the same action, without asking the model again.
	fn cached(&self, check: &GuardCheck<'_>, hit: &GuardVerdict) -> GuardRuleResult {
		let verdict = Verdict {
			score: hit.score.unwrap_or(1.0),
			label: hit.label.clone(),
			reason: hit.reason.clone(),
		};
		GuardRuleResult {
			strategy: None,
			event_id: Uuid::new_v4(),
			..combine(self.rule, check, Some(Ok((Strategy::Decision, verdict))), 0)
		}
	}

	/// What to store from the answered bundles: a pass for each message of a bundle below the threshold, a match for
	/// a bundle at or above it.
	fn verdicts(&self, check: &GuardCheck<'_>, bundles: &[BundleOutcome]) -> Vec<GuardVerdict> {
		let verdict = |hash: MessageHash, matched: bool, found: &Verdict| GuardVerdict {
			rule_id: self.rule.id,
			rule_version: self.rule.version,
			hash: hash.to_vec(),
			matched,
			score: Some(found.score),
			label: found.label.clone().filter(|_| matched),
			reason: found.reason.as_deref().filter(|_| matched).map(|reason| clip(reason, REASON_MAX_CHARS)),
		};
		bundles
			.iter()
			.filter_map(|(indices, outcome)| Some((indices, &outcome.as_ref().ok()?.1)))
			.flat_map(|(indices, found)| {
				if found.score >= check.threshold {
					self.chains(indices).last().map(|hash| verdict(*hash, true, found)).into_iter().collect()
				} else {
					indices.iter().map(|index| verdict(self.hashes[*index], false, found)).collect::<Vec<_>>()
				}
			})
			.collect()
	}
}

async fn check_bundles(state: &JobState, billing: Billing<'_>, check: &GuardCheck<'_>, units: &[String], unchecked: &[usize]) -> Result<Vec<BundleOutcome>, String> {
	let classifier = Classifier::new(state, billing, check).await?;
	let bundles = bundle(units, unchecked, classifier.bundle_bytes());
	if bundles.len() > MAX_BUNDLES {
		return Err("the conversation is too long to check".to_string());
	}
	let classifier = &classifier;
	Ok(stream::iter(bundles.into_iter().map(|indices| async move {
		let outcome = classifier.classify(&bundle_prompt(units, &indices)).await;
		(indices, outcome)
	}))
	.buffer_unordered(PARALLEL_BUNDLES)
	.collect()
	.await)
}

/// A bundle's messages to judge, with the messages before it as context.
fn bundle_prompt(units: &[String], indices: &[usize]) -> GuardPrompt {
	let first = indices.first().copied().unwrap_or_default();
	GuardPrompt {
		text: indices.iter().map(|index| units[*index].as_str()).collect::<Vec<_>>().join("\n\n"),
		context: units[first.saturating_sub(usize::from(MAX_CONTEXT_MESSAGES))..first].to_vec(),
	}
}
