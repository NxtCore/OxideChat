//! What a finished video is billed by. Omniference prices it by what the job says, which may be less than was needed to
//! reserve it.

use super::ProviderJob;
use crate::types::VideoEstimate;
use crate::types::gateway::estimate::{DEFAULT_VIDEO_RESOLUTION, DEFAULT_VIDEO_SECONDS, audio_flag, count_value};
use omniference::catalog::{ModelPricing, OptionalRates};
use omniference::types::VideoJob;
use rust_decimal::prelude::ToPrimitive;
use serde_json::Value;
use std::time::SystemTime;

/// How a finished video is recorded.
#[derive(Debug)]
pub enum BilledVideo {
	/// By the tokens it reports, like a response, for want of any other rate.
	Tokens(Value),
	/// By its length, or the cost the provider names.
	Length(Box<VideoJob>, Value),
}

/// Fills in what neither the finished job, its first reply nor the request names, as it was assumed for the
/// reservation, and falls back to the reserved cost when the price list has rates but none for this video.
#[must_use]
pub fn billed_video((job, created): (&ProviderJob, &VideoJob), finished: &Value, pricing: Option<&ModelPricing>, openrouter: bool) -> BilledVideo {
	let mut created = created.clone();
	let mut finished = finished.clone();
	// It was read by this ID; a proxy may name the job otherwise in its replies.
	if let Some(id) = finished.get_mut("id") {
		*id = Value::String(created.id.clone());
	}
	let tier = named(&finished, &created, &["service_tier"], |tier| tier.as_str().map(str::to_owned));
	let rates = pricing.map(|pricing| pricing.resolve(0, SystemTime::now(), tier.as_deref()).optional);
	let costs = created.provider_cost.is_some_and(|cost| cost > 0.0) || openrouter;
	let in_tokens = rates.as_ref().is_some_and(|rates| rates.per_video_second.is_none() && rates.video_rates.is_empty() && rates.per_request.is_none());
	let completed = finished["status"] == "completed";
	if in_tokens
		&& completed
		&& !costs
		&& let Some(mut finished) = with_token_usage(&finished)
	{
		if let Some(tier) = tier {
			finished["service_tier"] = Value::String(tier);
		}
		return BilledVideo::Tokens(finished);
	}
	let video = assume_unnamed(&finished, &mut created);
	if !costs && rates.is_some_and(|rates| leaves_out(&rates, &video)) {
		created.provider_cost = job.estimated_cost.to_f64();
	}
	BilledVideo::Length(Box::new(created), finished)
}

fn leaves_out(rates: &OptionalRates, video: &VideoEstimate) -> bool {
	!rates.video_rates.is_empty() && video.usage(rates).is_none()
}

/// The first readable value under one of `names`, in the order Omniference reads a job.
fn named<T>(finished: &Value, created: &VideoJob, names: &[&str], read: impl Fn(&Value) -> Option<T>) -> Option<T> {
	let of = |job: &dyn Fn(&str) -> Option<Value>| names.iter().find_map(|name| read(&job(name)?));
	of(&|name| finished.get(name).cloned())
		.or_else(|| of(&|name| created.raw.get(name).cloned()))
		.or_else(|| of(&|name| created.requested.get(name).cloned()))
}

fn assume_unnamed(finished: &Value, created: &mut VideoJob) -> VideoEstimate {
	let positive = |value: &Value| count_value(value).filter(|seconds| *seconds > 0);
	let measured = |job: &Value| job.pointer("/usage/duration_seconds").and_then(positive);
	let seconds = measured(finished).or_else(|| measured(&created.raw)).or_else(|| named(finished, created, &["seconds", "duration"], positive));
	let text = |value: &Value| value.as_str().map(str::trim).filter(|text| !text.is_empty()).map(str::to_owned);
	let resolution = named(finished, created, &["resolution", "size"], text);
	let audio = named(finished, created, &["generate_audio"], audio_flag);
	if seconds.is_none() {
		created.requested.insert("seconds".to_owned(), Value::from(DEFAULT_VIDEO_SECONDS));
	}
	if resolution.is_none() {
		created.requested.insert("resolution".to_owned(), Value::from(DEFAULT_VIDEO_RESOLUTION));
	}
	if audio.is_none() {
		created.requested.insert("generate_audio".to_owned(), Value::Bool(true));
	}
	VideoEstimate {
		seconds: u32::try_from(seconds.unwrap_or(DEFAULT_VIDEO_SECONDS)).unwrap_or(u32::MAX),
		resolutions: vec![resolution.unwrap_or_else(|| DEFAULT_VIDEO_RESOLUTION.to_owned())],
		audio: audio.unwrap_or(true),
	}
}

/// The job with its token counts under the names a response has; `None` when it reports none.
fn with_token_usage(finished: &Value) -> Option<Value> {
	let count = |names: [&str; 2]| names.into_iter().find_map(|name| count_value(&finished["usage"][name]));
	let input = count(["input_tokens", "prompt_tokens"]).unwrap_or(0);
	let total = || count_value(&finished["usage"]["total_tokens"]).map(|total| total.saturating_sub(input));
	let output = count(["output_tokens", "completion_tokens"]).or_else(total)?;
	let mut finished = finished.clone();
	finished["usage"]["input_tokens"] = Value::from(input);
	finished["usage"]["output_tokens"] = Value::from(output);
	Some(finished)
}
