//! Non-chat gateway model fallback: embeddings, rerank, decisions, images and audio never pass Omniference's
//! middleware chain, so [`MediaFallback`] walks a gateway model's targets around the skin call using [`TargetWalk`].

use super::{FailureAction, ServedTarget, TargetWalk, status_action};
use crate::types::{
	GatewayInference, GatewayModelAccessError, GatewayProviderModel, GatewayRoute, GatewayRun, JobState, error_response, translation,
};
use axum::http::StatusCode;
use axum::response::Response;
use omniference::types::Protocol;
use uuid::Uuid;

/// Marks the failure of an attempt whose provider may have started, and bill, a job nonetheless, as a response extension:
/// it is the answer, since another attempt could start a second one.
#[derive(Clone, Copy, Debug)]
pub struct MayHaveStarted;

/// Walks a non-chat gateway model's targets for `retries + 1` rounds, cooling down targets that fail (including a
/// lone target, for other keys of the same gateway model), until one answers or the request itself is refused.
pub struct MediaFallback {
	admitted_id: Uuid,
	walk: TargetWalk,
	last: Option<(Response, ServedTarget)>,
	skipped: Option<GatewayModelAccessError>,
}

impl MediaFallback {
	/// Starts a fallback walk when `inference` targets a gateway model; `None` for plain provider models.
	#[must_use]
	pub fn start(inference: &GatewayInference) -> Option<Self> {
		let gateway = inference.gateway.as_ref()?;
		let targets: Vec<Uuid> = std::iter::once(inference.model_id).chain(gateway.fallbacks.iter().copied()).collect();
		let rounds = usize::try_from(gateway.retries).unwrap_or(0) + 1;
		Some(Self {
			admitted_id: inference.model_id,
			walk: TargetWalk::new(gateway.id, &targets, None, rounds),
			last: None,
			skipped: None,
		})
	}

	/// Advances to the next target that is accessible, within budget and serves the route, pointing `inference` at it.
	/// Returns `None` once no targets remain.
	pub async fn next_target(&mut self, state: &JobState, run: &GatewayRun<'_>, inference: &mut GatewayInference) -> Option<Uuid> {
		while let Some((model_id, first)) = self.walk.next_target() {
			match ready(state, run, inference, &model_id, first && model_id == self.admitted_id).await {
				Ok(true) => return Some(model_id),
				Ok(false) => self.walk.exclude(model_id),
				Err(error) => {
					self.skipped = self.skipped.take().filter(|_| !matches!(error, GatewayModelAccessError::BudgetExceeded)).or(Some(error));
				}
			}
		}
		None
	}

	/// Records the response from `model_id` and returns `true` when the walk should stop.
	pub fn record(&mut self, model_id: Uuid, inference: &GatewayInference, response: Response) -> bool {
		let status = response.status();
		let started = response.extensions().get::<MayHaveStarted>().is_some();
		let done = status.is_success() || self.walk.failed(model_id, status_action(Some(status.as_u16()), "")) || started;
		self.last = Some((response, inference.served()));
		done
	}

	/// Leaves out `model_id`, which may not take the request, without a cooldown: its provider did not fail. `response`
	/// is the answer when no other target takes it or failed; returns whether it is so far.
	pub fn refuse(&mut self, model_id: Uuid, inference: &GatewayInference, response: Response) -> bool {
		self.walk.failed(model_id, FailureAction::Skip);
		let answers = self.last.is_none();
		if answers {
			self.last = Some((response, inference.served()));
		}
		answers
	}

	/// Finishes the walk, updating `inference` to the answering target or returning `503 gateway_model_unavailable`
	/// when every target's provider was excluded for not serving the route.
	///
	/// # Errors
	///
	/// Returns the last [`GatewayModelAccessError`] when every target was skipped by budget or access.
	pub fn finish(self, inference: &mut GatewayInference) -> Result<Response, GatewayModelAccessError> {
		match (self.last, self.skipped) {
			(Some((response, served)), _) => {
				inference.serve_from(served);
				Ok(response)
			}
			(None, Some(error)) => Err(error),
			(None, None) => Ok(error_response(
				StatusCode::SERVICE_UNAVAILABLE,
				translation("gateway.errors.gateway_model_unavailable"),
				"server_error",
				"gateway_model_unavailable",
			)),
		}
	}
}

/// Points `inference` at `model_id` with its own budget reservation unless it is the `first` attempt at the admitted
/// target, and says whether that target serves the route.
async fn ready(state: &JobState, run: &GatewayRun<'_>, inference: &mut GatewayInference, model_id: &Uuid, first: bool) -> Result<bool, GatewayModelAccessError> {
	if !first {
		GatewayProviderModel::switch_gateway_target(run.scope.db, &state.budget_ledger, run.scope.context, inference, model_id).await?;
	}
	Ok(serves_route(inference, run.scope.usage_type).await)
}

/// Whether the provider of `inference`'s target serves the route at all: Omniference refuses one it does not with 400
/// before sending anything, which must move on to the next target rather than answer.
pub async fn serves_route(inference: &GatewayInference, usage_type: &str) -> bool {
	let Some(route) = GatewayRoute::INFERENCE.into_iter().find(|route| route.usage_type == usage_type) else {
		return true;
	};
	let Some(protocol) = Protocol::MEDIA.into_iter().find(|protocol| protocol.path().strip_prefix("/v1") == Some(route.path)) else {
		return true;
	};
	crate::ai::registered_provider(&inference.provider_name)
		.await
		.is_none_or(|provider| provider.route(protocol).is_some())
}
