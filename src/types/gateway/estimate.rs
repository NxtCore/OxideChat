use super::{GatewayInference, GatewayLimitError, GatewayRatePolicy};
use crate::types::{TokenEstimate, UnitEstimate, VideoEstimate};
use omniference::types::providers::openai::{OpenAIChatRequest, OpenAIResponsesRequestPayload};
use serde::ser::{
	self, Serialize, SerializeMap, SerializeSeq, SerializeStruct, SerializeStructVariant, SerializeTuple, SerializeTupleStruct, SerializeTupleVariant, Serializer,
};
use serde_json::{Map, Value};
use std::fmt;
use std::io;

const EXTERNAL_INPUT_KEYS: [&str; 8] = [
	"image_url",
	"input_audio",
	"file_id",
	"file_url",
	"video_url",
	"previous_response_id",
	"conversation",
	"prompt",
];

/// Bytes of text per token, for requests whose estimate stands because no reply corrects it.
const BYTES_PER_TOKEN: u64 = 4;
/// Audio bytes per second assumed for uploads, a low speech bitrate so the duration is not underestimated.
const AUDIO_BYTES_PER_SECOND: u64 = 2_000;
/// Audio input tokens per second of speech for models priced in audio tokens.
const AUDIO_TOKENS_PER_SECOND: u64 = 25;
/// Transcript tokens per second of speech.
const TRANSCRIPT_TOKENS_PER_SECOND: u64 = 8;
/// Audio output tokens per input character for speech models priced in audio tokens.
const SPEECH_TOKENS_PER_CHARACTER: u64 = 2;
/// Input tokens reserved for every image uploaded to an image edit.
const IMAGE_INPUT_TOKENS: u64 = 6_000;
/// Documents one billed search covers.
const DOCUMENTS_PER_SEARCH: usize = 100;
/// Output tokens reserved for every generated image.
const IMAGE_OUTPUT_TOKENS: u64 = 8_000;

/// Seconds of a video whose request names no length.
pub(crate) const DEFAULT_VIDEO_SECONDS: u64 = 8;
/// The resolution of a video whose request names none.
pub(crate) const DEFAULT_VIDEO_RESOLUTION: &str = "720p";

#[derive(Clone, Copy, Debug)]
/// What a non-chat request is, as far as estimating it needs; its text fields are passed alongside.
pub enum MediaKind {
	/// `/embeddings`.
	Embeddings,
	/// `/rerank`, billed per search where the model has that rate.
	Rerank,
	/// `/ocr`, billed per page; the document is not text input.
	Ocr,
	/// `/completions` and `/fim/completions`, bounded by [`GatewayInference::completion_estimate`].
	Completion,
	/// `/videos`, billed per generated second.
	Video,
	/// `/moderations` and `/chat/moderations`: free at most providers, whose models skip the budget, else text input.
	Moderation,
	/// `/decisions`, whose input may carry images.
	Decision,
	/// `/images/generations` and `/images/edits`, with the number of uploaded images.
	Image { images: u64 },
	/// `/audio/transcriptions` and `/audio/translations`, with the size of the uploaded audio.
	Transcription { audio_bytes: u64 },
	/// `/audio/speech`.
	Speech,
}

/// Target-independent payload metrics computed in a single zero-allocation pass.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PayloadStats {
	pub bytes: u64,
	pub has_external_input: bool,
}

/// Token bounds of one request and whether the limiter must reserve them.
pub struct GatewayEstimate {
	result: Result<TokenEstimate, GatewayLimitError>,
	limited: bool,
}

impl GatewayEstimate {
	#[must_use]
	/// Bounds used to price the request; an unbounded request is priced at zero.
	pub fn tokens(&self) -> TokenEstimate {
		self.result.as_ref().cloned().unwrap_or_default()
	}

	/// Tokens for the limiter, which only reserves them when token rules apply.
	///
	/// # Errors
	/// Returns the estimation failure when token rules apply and no bound could be computed.
	pub fn limiter_tokens(self) -> Result<u64, GatewayLimitError> {
		match self.result {
			Ok(tokens) if self.limited => Ok(tokens.total()),
			Err(error) if self.limited => Err(error),
			_ => Ok(0),
		}
	}
}

impl GatewayInference {
	fn estimate_split_from_stats(&self, stats: PayloadStats, output_max: Option<u64>, choices: u64) -> Result<TokenEstimate, GatewayLimitError> {
		let output = output_max
			.or(self.max_output_tokens.map(u64::from))
			.filter(|value| *value > 0)
			.ok_or(GatewayLimitError::Misconfigured)?;
		let input = self.estimate_input_from_stats(stats)?;
		let choices = choices.max(1);
		Ok(TokenEstimate::text(input.saturating_mul(choices), output.saturating_mul(choices)))
	}

	fn estimate_input_from_stats(&self, stats: PayloadStats) -> Result<u64, GatewayLimitError> {
		if stats.has_external_input {
			return self.context_length.map(u64::from).ok_or(GatewayLimitError::Misconfigured);
		}
		Ok(TokenEstimate::input_for_bytes(stats.bytes))
	}

	/// Bounds a non-chat request from its JSON body or form text fields: text input plus the units
	/// each kind is billed by (one request, searches, audio seconds and tokens, characters, images),
	/// reusing inspected [`PayloadStats`] across fallback targets.
	pub fn media_estimate(
		&self,
		policy: &GatewayRatePolicy,
		kind: MediaKind,
		fields: &Map<String, Value>,
		cached: &mut Option<PayloadStats>,
	) -> GatewayEstimate {
		let stats = *cached.get_or_insert_with(|| inspect_map(fields));
		let input = match kind {
			MediaKind::Decision => self.estimate_input_from_stats(stats),
			MediaKind::Ocr | MediaKind::Video => Ok(0),
			MediaKind::Moderation => Ok(stats.bytes.saturating_sub(uploaded_image_bytes(fields)).div_ceil(BYTES_PER_TOKEN)),
			_ => Ok(TokenEstimate::input_for_bytes(stats.bytes)),
		};
		let result = input.map(|input| media_tokens(kind, fields, input));
		GatewayEstimate {
			result,
			limited: policy.has_token_rules(),
		}
	}

	/// Bounds a text completion: every choice of every prompt may reach the output maximum. Without one the model's is
	/// reserved but not sent, since servers stop much earlier by default and each has a default of its own;
	/// [`Self::uncapped`] then lets a fallback target reserve its own maximum.
	pub fn completion_estimate(&mut self, policy: &GatewayRatePolicy, request: &Map<String, Value>, cached: &mut Option<PayloadStats>) -> GatewayEstimate {
		let stats = *cached.get_or_insert_with(|| inspect_map(request));
		let mut one_token = media_tokens(MediaKind::Completion, request, TokenEstimate::input_for_bytes(stats.bytes));
		one_token.output = completion_choices(request);
		one_token.service_tier = request.get("service_tier").and_then(Value::as_str).map(str::to_owned);
		let given: Vec<Option<u64>> = spellings(request, &["max_tokens", "max_completion_tokens", "n_predict", "max_length", "max_new_tokens"]).map(count_value).collect();
		let largest = given.iter().copied().flatten().max().filter(|largest| *largest > 0);
		// Every server knows `max_tokens`, though some read 0 as no limit; the other names only raise what is reserved,
		// since a server that ignores them generates more. One that is no count may mean no limit, as llama.cpp's `-1`.
		// Some servers skip a limit given as text.
		let limited = request.get("max_tokens").filter(|limit| limit.is_number()).and_then(count_value).is_some_and(|limit| limit > 0);
		let asked = largest.filter(|_| limited && given.iter().all(Option::is_some));
		let bound = self.max_output_tokens.map(u64::from).or(largest.filter(|_| limited));
		let output = asked.or(bound.map(|bound| bound.max(largest.unwrap_or(0))));
		let result = output.ok_or(GatewayLimitError::Misconfigured).map(|output| one_token.clone().with_output_of(output));
		self.uncapped = asked.is_none().then(|| (one_token, largest.unwrap_or(0)));
		GatewayEstimate { result, limited: policy.has_token_rules() }
	}

	/// The estimate for a fallback target with `max_output_tokens`: the admitted one, unless that was bounded by the
	/// model instead of the request.
	#[must_use]
	pub fn estimate_for(&self, max_output_tokens: Option<u32>) -> TokenEstimate {
		match (&self.uncapped, max_output_tokens) {
			(Some((one_token, requested)), Some(output)) => one_token.clone().with_output_of(u64::from(output).max(*requested)),
			_ => self.estimate.clone(),
		}
	}

	/// Bounds a Chat Completions request; the output maximum is applied only when token rules reserve it,
	/// reusing inspected [`PayloadStats`] across fallback targets when the payload is unchanged.
	pub fn chat_estimate(
		&self,
		policy: &GatewayRatePolicy,
		request: &mut OpenAIChatRequest,
		cached: &mut Option<PayloadStats>,
	) -> GatewayEstimate {
		let limited = policy.has_token_rules();
		let output_max = request.max_completion_tokens.or(request.max_tokens).or(self.max_output_tokens);
		if limited && request.max_completion_tokens.is_none() && request.max_tokens.is_none() && output_max.is_some() {
			request.max_completion_tokens = output_max;
			*cached = None;
		}
		let stats = match *cached {
			Some(stats) => Ok(stats),
			None => inspect_serializable(&*request).inspect(|&stats| {
				*cached = Some(stats);
			}),
		};
		let result = stats
			.map_err(|_| GatewayLimitError::Unavailable)
			.and_then(|stats| self.estimate_split_from_stats(stats, output_max.map(u64::from), u64::from(request.n.unwrap_or(1))))
			.map(|tokens| tokens.on_tier(tier_name(&request.service_tier)));
		GatewayEstimate { result, limited }
	}

	/// Bounds a Responses request; the output maximum is applied only when token rules reserve it,
	/// reusing inspected [`PayloadStats`] across fallback targets when the payload is unchanged.
	pub fn responses_estimate(
		&self,
		policy: &GatewayRatePolicy,
		request: &mut OpenAIResponsesRequestPayload,
		cached: &mut Option<PayloadStats>,
	) -> GatewayEstimate {
		let limited = policy.has_token_rules();
		if limited && request.max_output_tokens.is_none() && self.max_output_tokens.is_some() {
			request.max_output_tokens = self.max_output_tokens.map(i64::from);
			*cached = None;
		}
		let output_max = request.max_output_tokens.and_then(|value| u64::try_from(value).ok());
		let stats = match *cached {
			Some(stats) => Ok(stats),
			None => inspect_serializable(&*request).inspect(|&stats| {
				*cached = Some(stats);
			}),
		};
		let result = stats
			.map_err(|_| GatewayLimitError::Unavailable)
			.and_then(|stats| self.estimate_split_from_stats(stats, output_max, 1))
			.map(|tokens| tokens.on_tier(tier_name(&request.service_tier)));
		GatewayEstimate { result, limited }
	}

	/// Bounds an Anthropic Messages request; the output maximum is applied only when token rules reserve it,
	/// reusing inspected [`PayloadStats`] across fallback targets when the payload is unchanged.
	pub fn messages_estimate(
		&self,
		policy: &GatewayRatePolicy,
		request: &mut Map<String, Value>,
		cached: &mut Option<PayloadStats>,
	) -> GatewayEstimate {
		let limited = policy.has_token_rules();
		if limited && !request.contains_key("max_tokens") && let Some(max) = self.max_output_tokens {
			request.insert("max_tokens".to_owned(), Value::from(max));
			*cached = None;
		}
		let output_max = request.get("max_tokens").and_then(Value::as_u64);
		let stats = *cached.get_or_insert_with(|| inspect_map(request));
		let result = self
			.estimate_split_from_stats(stats, output_max, 1)
			.map(|tokens| tokens.on_tier(request.get("service_tier").and_then(Value::as_str).map(str::to_owned)));
		GatewayEstimate { result, limited }
	}
}

fn tier_name(tier: &impl serde::Serialize) -> Option<String> {
	serde_json::to_value(tier).ok()?.as_str().map(str::to_owned)
}

/// Bounds one request of the web chat image tool or the Images page for `count` images from a prompt and its input images.
#[must_use]
pub fn image_estimate(prompt_bytes: u64, input_images: u64, count: u32) -> TokenEstimate {
	let fields = Map::from_iter([("n".to_owned(), Value::from(count))]);
	media_tokens(MediaKind::Image { images: input_images }, &fields, TokenEstimate::input_for_bytes(prompt_bytes))
}

/// Bounds one knowledge embedding or rerank request over `bytes` of text, counting the request and, for a rerank, the search.
#[must_use]
pub fn knowledge_estimate(bytes: u64, kind: MediaKind) -> TokenEstimate {
	media_tokens(kind, &Map::new(), TokenEstimate::input_for_bytes(bytes))
}

fn media_tokens(kind: MediaKind, fields: &Map<String, Value>, input: u64) -> TokenEstimate {
	let mut units = UnitEstimate { requests: 1, ..UnitEstimate::default() };
	let mut estimate = TokenEstimate::text(input, 0);
	match kind {
		MediaKind::Embeddings | MediaKind::Decision | MediaKind::Completion | MediaKind::Moderation => {}
		MediaKind::Rerank => units.searches = fields.get("documents").and_then(Value::as_array).map_or(1, |documents| u32::try_from(documents.len().div_ceil(DOCUMENTS_PER_SEARCH)).unwrap_or(u32::MAX).max(1)),
		MediaKind::Video => {
			units.video = Some(video_estimate(fields));
			estimate.service_tier = fields.get("service_tier").and_then(Value::as_str).map(str::to_owned);
		}
		// shortcut: without `pages` the page count is unknown before the reply, so one page is reserved and the budget settles to the billed pages.
		MediaKind::Ocr => units.pages = fields.get("pages").and_then(Value::as_array).map_or(1, |pages| u32::try_from(pages.len()).unwrap_or(u32::MAX).max(1)),
		MediaKind::Image { images } => {
			let count = image_count(fields);
			units.requests = u32::try_from(count).unwrap_or(u32::MAX);
			estimate.input = input.saturating_add(images.saturating_mul(IMAGE_INPUT_TOKENS));
			estimate.output = count.saturating_mul(IMAGE_OUTPUT_TOKENS);
		}
		MediaKind::Transcription { audio_bytes } => {
			let seconds = audio_bytes.div_ceil(AUDIO_BYTES_PER_SECOND).max(1);
			units.audio_seconds = seconds;
			units.input_audio_tokens = seconds.saturating_mul(AUDIO_TOKENS_PER_SECOND);
			estimate.output = seconds.saturating_mul(TRANSCRIPT_TOKENS_PER_SECOND);
		}
		MediaKind::Speech => {
			let characters = fields.get("input").and_then(Value::as_str).map_or(0, |input| input.chars().count() as u64);
			units.characters = characters;
			units.output_audio_tokens = characters.saturating_mul(SPEECH_TOKENS_PER_CHARACTER);
		}
	}
	estimate.units = units;
	estimate
}

/// The field of a video request servers may read in two ways: one given twice in a form or in a spelling only lenient
/// servers know, a length or resolution that cannot be read here, or lengths that disagree. The video would be another
/// one than its reservation.
#[must_use]
pub fn ambiguous_video_field(fields: &Map<String, Value>) -> Option<&'static str> {
	const SCALARS: [&str; 7] = ["seconds", "duration", "resolution", "size", "generate_audio", "service_tier", "previous_job_id"];
	if let Some(name) = SCALARS.into_iter().find(|name| fields.get(*name).is_some_and(|value| value.is_array() || value.is_object())) {
		return Some(name);
	}
	let known = || SCALARS.into_iter().chain(["model", "prompt", "provider", "allowed_providers"]);
	if let Some(name) = fields.keys().find_map(|given| known().find(|name| given != name && folded_name(given) == *name)) {
		return Some(name);
	}
	if fields.get("generate_audio").is_some_and(|audio| !audio.is_null() && audio_flag(audio).is_none()) {
		return Some("generate_audio");
	}
	// It is stored with the job, and the database takes no NUL.
	if let Some(name) = SCALARS.into_iter().find(|name| fields.get(*name).and_then(Value::as_str).is_some_and(|text| text.contains(char::is_control))) {
		return Some(name);
	}
	let given = |name: &str| fields.get(name).filter(|value| !value.is_null() && value.as_str().is_none_or(|text| !text.trim().is_empty()));
	let length = ["seconds", "duration"].into_iter().find(|name| given(name).is_some_and(|value| count_value(value).is_none()));
	let picture = ["resolution", "size"].into_iter().find(|name| given(name).is_some_and(|value| !value.is_string()));
	if length.or(picture).is_some() {
		return length.or(picture);
	}
	let seconds = |name: &str| fields.get(name).and_then(count_value).filter(|seconds| *seconds > 0);
	matches!((seconds("seconds"), seconds("duration")), (Some(a), Some(b)) if a != b).then_some("duration")
}

/// Whether a text is JSON a form had to flatten.
pub(super) fn holds_json(text: &str) -> bool {
	text.trim_start().starts_with(['{', '['])
}

/// A field that asks for more video than [`video_estimate`] counts: a length in frames, a size in pixels, several videos,
/// any of the counted ones inside of a server's own options, or JSON text only another reader may understand.
#[must_use]
pub fn uncounted_video_field(fields: &Map<String, Value>) -> Option<String> {
	fields.iter().find_map(|(name, value)| {
		// A form nests options as `extra_params[num_frames]`.
		if name.contains('[') {
			return name.split(['[', ']']).any(|part| uncounted(part, value, true).is_some()).then(|| name.clone());
		}
		uncounted(name, value, false)
	})
}

fn uncounted(name: &str, value: &Value, nested: bool) -> Option<String> {
	const SIZES: [&str; 9] = ["numframes", "frames", "framecount", "width", "height", "durationseconds", "durationsecs", "videolength", "videoduration"];
	const COUNTS: [&str; 11] = ["batchsize", "numoutputsperprompt", "numvideosperprompt", "numimagesperprompt", "n", "samplecount", "numsamples", "numoutputs", "numvideos", "numberofvideos", "numberresults"];
	const COUNTED: [&str; 7] = ["seconds", "duration", "resolution", "size", "generateaudio", "servicetier", "previousjobid"];
	if value.is_null() {
		return None;
	}
	let plain: String = folded_name(name).chars().filter(char::is_ascii_alphanumeric).collect();
	let plain = plain.as_str();
	let counted = nested || !["seconds", "duration", "resolution", "size", "generate_audio", "service_tier", "previous_job_id"].contains(&name);
	if SIZES.contains(&plain) || (counted && COUNTED.contains(&plain)) || (COUNTS.contains(&plain) && count_value(value) != Some(1)) {
		return Some(name.to_owned());
	}
	match value {
		Value::Object(fields) => fields.iter().find_map(|(name, value)| uncounted(name, value, true)),
		Value::Array(items) => items.iter().find_map(|item| uncounted(name, item, nested)),
		// A prompt written as JSON is still only text to the model.
		Value::String(text) if holds_json(text) && !["prompt", "negativeprompt"].contains(&plain) => match serde_json::from_str(text) {
			Ok(value) => uncounted(name, &value, true),
			Err(_) => Some(name.to_owned()),
		},
		_ => None,
	}
}

/// Seconds, resolution and sound as every provider names them, else what most models default to. A server may read
/// either name, so the longer length and every resolution count; sound left open is taken to be on, which costs more.
fn video_estimate(fields: &Map<String, Value>) -> VideoEstimate {
	let given = |names: [&'static str; 2]| names.into_iter().filter_map(|name| fields.get(name));
	let seconds = given(["seconds", "duration"]).filter_map(count_value).max().filter(|seconds| *seconds > 0).unwrap_or(DEFAULT_VIDEO_SECONDS);
	let mut resolutions: Vec<String> = given(["resolution", "size"]).filter_map(Value::as_str).map(str::trim).filter(|text| !text.is_empty()).map(str::to_owned).collect();
	if resolutions.is_empty() {
		resolutions.push(DEFAULT_VIDEO_RESOLUTION.to_owned());
	}
	let silent = fields.get("generate_audio").and_then(audio_flag) == Some(false);
	VideoEstimate {
		seconds: u32::try_from(seconds).unwrap_or(u32::MAX),
		resolutions,
		audio: !silent,
	}
}

/// A boolean in every way Python servers read one; `None` for anything else.
pub(crate) fn audio_flag(value: &Value) -> Option<bool> {
	let text = match value {
		Value::Bool(flag) => return Some(*flag),
		Value::Number(number) => number.to_string(),
		Value::String(text) => text.trim().to_ascii_lowercase(),
		_ => return None,
	};
	match text.as_str() {
		"true" | "1" | "yes" | "on" | "t" | "y" => Some(true),
		"false" | "0" | "no" | "off" | "f" | "n" => Some(false),
		_ => None,
	}
}

/// Rewrites what the finished video is priced by as Omniference reads it: `generate_audio` as a boolean, or its text in a
/// form, and the others without blanks around them or left out.
pub fn tidy_video_fields(fields: &mut Map<String, Value>, form: bool) {
	for name in ["seconds", "duration", "resolution", "size", "service_tier"] {
		let Some(text) = fields.get(name).and_then(Value::as_str).map(|text| text.trim().to_owned()) else { continue };
		if text.is_empty() {
			fields.remove(name);
		} else {
			fields.insert(name.to_owned(), Value::String(text));
		}
	}
	if let Some(audio) = fields.get_mut("generate_audio")
		&& let Some(flag) = audio_flag(audio)
	{
		*audio = if form { Value::String(flag.to_string()) } else { Value::Bool(flag) };
	}
}

/// Bytes of the `data:` URLs in `image_url` parts, which are pictures and not text input.
fn uploaded_image_bytes(fields: &Map<String, Value>) -> u64 {
	fn data_url(value: &Value) -> u64 {
		let url = value.as_str().or_else(|| value["url"].as_str());
		url.filter(|url| url.starts_with("data:")).map_or(0, json_str_len)
	}
	fn nested(value: &Value) -> u64 {
		match value {
			Value::Array(items) => items.iter().map(nested).sum(),
			Value::Object(fields) => uploaded_image_bytes(fields),
			_ => 0,
		}
	}
	fields.iter().map(|(name, value)| if name == "image_url" { data_url(value) } else { nested(value) }).sum()
}

fn image_count(fields: &Map<String, Value>) -> u64 {
	fields.get("n").and_then(count_value).unwrap_or(1).max(1)
}

/// A count as a provider reads it: a number, which some clients send as a float, or its text.
pub(crate) fn count_value(value: &Value) -> Option<u64> {
	match value {
		Value::Number(number) => number.as_u64().or_else(|| number.as_f64().and_then(whole_count)),
		Value::String(text) => text.trim().parse().ok().or_else(|| text.trim().parse().ok().and_then(whole_count)),
		_ => None,
	}
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn whole_count(value: f64) -> Option<u64> {
	(value.is_finite() && value >= 0.0).then(|| value.ceil() as u64)
}

/// A field name as a lenient server matches it: Go's JSON reader folds case, also for the two letters outside ASCII.
fn folded_name(name: &str) -> String {
	let fold = |letter: char| match letter {
		'\u{17f}' => 's',
		'\u{212a}' => 'k',
		letter => letter.to_ascii_lowercase(),
	};
	name.chars().map(fold).collect()
}

/// Whether only a lenient server takes `name` for one of `known`.
pub(crate) fn respells(name: &str, known: &[&str]) -> bool {
	!known.contains(&name) && known.contains(&folded_name(name).as_str())
}

/// The values given under any spelling of `names`.
fn spellings<'a>(fields: &'a Map<String, Value>, names: &'a [&str]) -> impl Iterator<Item = &'a Value> {
	fields.iter().filter(|(name, value)| !value.is_null() && names.contains(&folded_name(name).as_str())).map(|(_, value)| value)
}

/// How many completions a request generates: every choice, or candidate of `best_of`, of every prompt.
fn completion_choices(fields: &Map<String, Value>) -> u64 {
	let entries = |value: &Value| match value {
		Value::Array(entries) if !entries.iter().any(Value::is_number) => entries.len() as u64,
		_ => 1,
	};
	let prompts = spellings(fields, &["prompt", "prompt_embeds"]).map(entries).fold(0, u64::saturating_add).max(1);
	let choices = spellings(fields, &["n", "best_of", "n_cmpl"]).filter_map(count_value).max();
	choices.unwrap_or(1).max(1).saturating_mul(prompts)
}

#[inline]
fn is_external_input_key(key: &str) -> bool {
	EXTERNAL_INPUT_KEYS.contains(&key)
}

/// Counts exact compact JSON byte length of a string, matching `serde_json::to_vec`.
#[inline]
fn json_str_len(s: &str) -> u64 {
	let mut len = 2u64; // opening and closing quotes
	for &b in s.as_bytes() {
		len += match b {
			b'"' | b'\\' | 0x08 | 0x09 | 0x0A | 0x0C | 0x0D => 2,
			0x00..=0x1F => 6,
			_ => 1,
		};
	}
	len
}

struct ByteCounter {
	bytes: u64,
}

impl io::Write for ByteCounter {
	#[inline]
	fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
		self.bytes = self.bytes.saturating_add(buf.len() as u64);
		Ok(buf.len())
	}

	#[inline]
	fn flush(&mut self) -> io::Result<()> {
		Ok(())
	}
}

#[inline]
fn json_display_len(value: impl fmt::Display) -> u64 {
	use io::Write;
	let mut counter = ByteCounter { bytes: 0 };
	let _ = write!(&mut counter, "{value}");
	counter.bytes
}

#[inline]
fn json_serde_len(value: &impl Serialize) -> Result<u64, InspectError> {
	let mut counter = ByteCounter { bytes: 0 };
	serde_json::to_writer(&mut counter, value).map_err(|_| InspectError)?;
	Ok(counter.bytes)
}

/// Directly traverses a `serde_json::Map<String, Value>` in one pass without allocating.
#[must_use]
pub fn inspect_map(fields: &Map<String, Value>) -> PayloadStats {
	let mut stats = PayloadStats {
		bytes: 0,
		has_external_input: false,
	};
	walk_map(fields, &mut stats);
	stats
}

fn walk_map(fields: &Map<String, Value>, stats: &mut PayloadStats) {
	stats.bytes = stats.bytes.saturating_add(2); // '{' and '}'
	if fields.len() > 1 {
		stats.bytes = stats.bytes.saturating_add((fields.len() - 1) as u64);
	}
	for (key, value) in fields {
		stats.bytes = stats.bytes.saturating_add(json_str_len(key)).saturating_add(1); // ':'
		if !stats.has_external_input && is_external_input_key(key) && !value.is_null() {
			stats.has_external_input = true;
		}
		walk_value(value, stats);
	}
}

fn walk_value(value: &Value, stats: &mut PayloadStats) {
	match value {
		Value::Null => stats.bytes = stats.bytes.saturating_add(4),
		Value::Bool(true) => stats.bytes = stats.bytes.saturating_add(4),
		Value::Bool(false) => stats.bytes = stats.bytes.saturating_add(5),
		Value::Number(number) => {
			if let Ok(len) = json_serde_len(number) {
				stats.bytes = stats.bytes.saturating_add(len);
			}
		}
		Value::String(text) => stats.bytes = stats.bytes.saturating_add(json_str_len(text)),
		Value::Array(items) => {
			stats.bytes = stats.bytes.saturating_add(2); // '[' and ']'
			if items.len() > 1 {
				stats.bytes = stats.bytes.saturating_add((items.len() - 1) as u64);
			}
			for item in items {
				walk_value(item, stats);
			}
		}
		Value::Object(map) => walk_map(map, stats),
	}
}

/// Inspects any `serde::Serialize` value in one pass without allocating a JSON buffer.
pub fn inspect_serializable<T: Serialize + ?Sized>(value: &T) -> Result<PayloadStats, InspectError> {
	let mut inspector = JsonInspector {
		bytes: 0,
		has_external_input: false,
	};
	value.serialize(&mut inspector)?;
	Ok(PayloadStats {
		bytes: inspector.bytes,
		has_external_input: inspector.has_external_input,
	})
}

#[derive(Debug)]
pub struct InspectError;

impl fmt::Display for InspectError {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		f.write_str("failed to inspect serializable payload")
	}
}

impl std::error::Error for InspectError {}

impl ser::Error for InspectError {
	fn custom<T: fmt::Display>(_msg: T) -> Self {
		Self
	}
}

struct JsonInspector {
	bytes: u64,
	has_external_input: bool,
}

impl JsonInspector {
	#[inline]
	fn add(&mut self, n: u64) {
		self.bytes = self.bytes.saturating_add(n);
	}
}

/// Wraps `&mut JsonInspector` to also record whether the top-level serialized value is JSON `null`.
struct NullTrackingInspector<'a> {
	inner: &'a mut JsonInspector,
	is_null: bool,
}

impl<'a> NullTrackingInspector<'a> {
	fn new(inner: &'a mut JsonInspector) -> Self {
		Self { inner, is_null: false }
	}
}

impl<'a> Serializer for &'a mut NullTrackingInspector<'_> {
	type Ok = ();
	type Error = InspectError;
	type SerializeSeq = SeqInspector<'a>;
	type SerializeTuple = SeqInspector<'a>;
	type SerializeTupleStruct = SeqInspector<'a>;
	type SerializeTupleVariant = TupleVariantInspector<'a>;
	type SerializeMap = MapInspector<'a>;
	type SerializeStruct = StructInspector<'a>;
	type SerializeStructVariant = StructVariantInspector<'a>;

	fn serialize_bool(self, v: bool) -> Result<(), InspectError> {
		self.inner.serialize_bool(v)
	}
	fn serialize_i8(self, v: i8) -> Result<(), InspectError> {
		self.inner.serialize_i8(v)
	}
	fn serialize_i16(self, v: i16) -> Result<(), InspectError> {
		self.inner.serialize_i16(v)
	}
	fn serialize_i32(self, v: i32) -> Result<(), InspectError> {
		self.inner.serialize_i32(v)
	}
	fn serialize_i64(self, v: i64) -> Result<(), InspectError> {
		self.inner.serialize_i64(v)
	}
	fn serialize_i128(self, v: i128) -> Result<(), InspectError> {
		self.inner.serialize_i128(v)
	}
	fn serialize_u8(self, v: u8) -> Result<(), InspectError> {
		self.inner.serialize_u8(v)
	}
	fn serialize_u16(self, v: u16) -> Result<(), InspectError> {
		self.inner.serialize_u16(v)
	}
	fn serialize_u32(self, v: u32) -> Result<(), InspectError> {
		self.inner.serialize_u32(v)
	}
	fn serialize_u64(self, v: u64) -> Result<(), InspectError> {
		self.inner.serialize_u64(v)
	}
	fn serialize_u128(self, v: u128) -> Result<(), InspectError> {
		self.inner.serialize_u128(v)
	}
	fn serialize_f32(self, v: f32) -> Result<(), InspectError> {
		if !v.is_finite() {
			self.is_null = true;
		}
		self.inner.serialize_f32(v)
	}
	fn serialize_f64(self, v: f64) -> Result<(), InspectError> {
		if !v.is_finite() {
			self.is_null = true;
		}
		self.inner.serialize_f64(v)
	}
	fn serialize_char(self, v: char) -> Result<(), InspectError> {
		self.inner.serialize_char(v)
	}
	fn serialize_str(self, v: &str) -> Result<(), InspectError> {
		self.inner.serialize_str(v)
	}
	fn serialize_bytes(self, v: &[u8]) -> Result<(), InspectError> {
		self.inner.serialize_bytes(v)
	}
	fn serialize_none(self) -> Result<(), InspectError> {
		self.is_null = true;
		self.inner.serialize_none()
	}
	fn serialize_some<T: ?Sized + Serialize>(self, value: &T) -> Result<(), InspectError> {
		value.serialize(self)
	}
	fn serialize_unit(self) -> Result<(), InspectError> {
		self.is_null = true;
		self.inner.serialize_unit()
	}
	fn serialize_unit_struct(self, name: &'static str) -> Result<(), InspectError> {
		self.is_null = true;
		self.inner.serialize_unit_struct(name)
	}
	fn serialize_unit_variant(self, name: &'static str, variant_index: u32, variant: &'static str) -> Result<(), InspectError> {
		self.inner.serialize_unit_variant(name, variant_index, variant)
	}
	fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _name: &'static str, value: &T) -> Result<(), InspectError> {
		value.serialize(self)
	}
	fn serialize_newtype_variant<T: ?Sized + Serialize>(self, name: &'static str, variant_index: u32, variant: &'static str, value: &T) -> Result<(), InspectError> {
		self.inner.serialize_newtype_variant(name, variant_index, variant, value)
	}
	fn serialize_seq(self, len: Option<usize>) -> Result<Self::SerializeSeq, InspectError> {
		self.inner.serialize_seq(len)
	}
	fn serialize_tuple(self, len: usize) -> Result<Self::SerializeTuple, InspectError> {
		self.inner.serialize_tuple(len)
	}
	fn serialize_tuple_struct(self, name: &'static str, len: usize) -> Result<Self::SerializeTupleStruct, InspectError> {
		self.inner.serialize_tuple_struct(name, len)
	}
	fn serialize_tuple_variant(self, name: &'static str, variant_index: u32, variant: &'static str, len: usize) -> Result<Self::SerializeTupleVariant, InspectError> {
		self.inner.serialize_tuple_variant(name, variant_index, variant, len)
	}
	fn serialize_map(self, len: Option<usize>) -> Result<Self::SerializeMap, InspectError> {
		self.inner.serialize_map(len)
	}
	fn serialize_struct(self, name: &'static str, len: usize) -> Result<Self::SerializeStruct, InspectError> {
		self.inner.serialize_struct(name, len)
	}
	fn serialize_struct_variant(self, name: &'static str, variant_index: u32, variant: &'static str, len: usize) -> Result<Self::SerializeStructVariant, InspectError> {
		self.inner.serialize_struct_variant(name, variant_index, variant, len)
	}
}

impl<'a> Serializer for &'a mut JsonInspector {
	type Ok = ();
	type Error = InspectError;
	type SerializeSeq = SeqInspector<'a>;
	type SerializeTuple = SeqInspector<'a>;
	type SerializeTupleStruct = SeqInspector<'a>;
	type SerializeTupleVariant = TupleVariantInspector<'a>;
	type SerializeMap = MapInspector<'a>;
	type SerializeStruct = StructInspector<'a>;
	type SerializeStructVariant = StructVariantInspector<'a>;

	fn serialize_bool(self, v: bool) -> Result<(), InspectError> {
		self.add(if v { 4 } else { 5 });
		Ok(())
	}
	fn serialize_i8(self, v: i8) -> Result<(), InspectError> {
		self.add(json_display_len(v));
		Ok(())
	}
	fn serialize_i16(self, v: i16) -> Result<(), InspectError> {
		self.add(json_display_len(v));
		Ok(())
	}
	fn serialize_i32(self, v: i32) -> Result<(), InspectError> {
		self.add(json_display_len(v));
		Ok(())
	}
	fn serialize_i64(self, v: i64) -> Result<(), InspectError> {
		self.add(json_display_len(v));
		Ok(())
	}
	fn serialize_i128(self, v: i128) -> Result<(), InspectError> {
		self.add(json_display_len(v));
		Ok(())
	}
	fn serialize_u8(self, v: u8) -> Result<(), InspectError> {
		self.add(json_display_len(v));
		Ok(())
	}
	fn serialize_u16(self, v: u16) -> Result<(), InspectError> {
		self.add(json_display_len(v));
		Ok(())
	}
	fn serialize_u32(self, v: u32) -> Result<(), InspectError> {
		self.add(json_display_len(v));
		Ok(())
	}
	fn serialize_u64(self, v: u64) -> Result<(), InspectError> {
		self.add(json_display_len(v));
		Ok(())
	}
	fn serialize_u128(self, v: u128) -> Result<(), InspectError> {
		self.add(json_display_len(v));
		Ok(())
	}
	fn serialize_f32(self, v: f32) -> Result<(), InspectError> {
		self.add(json_serde_len(&v)?);
		Ok(())
	}
	fn serialize_f64(self, v: f64) -> Result<(), InspectError> {
		self.add(json_serde_len(&v)?);
		Ok(())
	}
	fn serialize_char(self, v: char) -> Result<(), InspectError> {
		let mut buf = [0u8; 4];
		self.add(json_str_len(v.encode_utf8(&mut buf)));
		Ok(())
	}
	fn serialize_str(self, v: &str) -> Result<(), InspectError> {
		self.add(json_str_len(v));
		Ok(())
	}
	fn serialize_bytes(self, v: &[u8]) -> Result<(), InspectError> {
		self.add(2); // '[' and ']'
		if v.len() > 1 {
			self.add((v.len() - 1) as u64);
		}
		for &b in v {
			self.add(if b >= 100 { 3 } else if b >= 10 { 2 } else { 1 });
		}
		Ok(())
	}
	fn serialize_none(self) -> Result<(), InspectError> {
		self.add(4); // "null"
		Ok(())
	}
	fn serialize_some<T: ?Sized + Serialize>(self, value: &T) -> Result<(), InspectError> {
		value.serialize(self)
	}
	fn serialize_unit(self) -> Result<(), InspectError> {
		self.add(4); // "null"
		Ok(())
	}
	fn serialize_unit_struct(self, _name: &'static str) -> Result<(), InspectError> {
		self.add(4); // "null"
		Ok(())
	}
	fn serialize_unit_variant(self, _name: &'static str, _variant_index: u32, variant: &'static str) -> Result<(), InspectError> {
		self.add(json_str_len(variant));
		Ok(())
	}
	fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _name: &'static str, value: &T) -> Result<(), InspectError> {
		value.serialize(self)
	}
	fn serialize_newtype_variant<T: ?Sized + Serialize>(self, _name: &'static str, _variant_index: u32, variant: &'static str, value: &T) -> Result<(), InspectError> {
		self.add(1 + json_str_len(variant) + 1); // '{' + "variant" + ':'
		if !self.has_external_input && is_external_input_key(variant) {
			let mut tracker = NullTrackingInspector::new(self);
			value.serialize(&mut tracker)?;
			if !tracker.is_null {
				tracker.inner.has_external_input = true;
			}
		} else {
			value.serialize(&mut *self)?;
		}
		self.add(1); // '}'
		Ok(())
	}
	fn serialize_seq(self, _len: Option<usize>) -> Result<Self::SerializeSeq, InspectError> {
		self.add(1); // '['
		Ok(SeqInspector { inner: self, first: true })
	}
	fn serialize_tuple(self, _len: usize) -> Result<Self::SerializeTuple, InspectError> {
		self.add(1); // '['
		Ok(SeqInspector { inner: self, first: true })
	}
	fn serialize_tuple_struct(self, _name: &'static str, _len: usize) -> Result<Self::SerializeTupleStruct, InspectError> {
		self.add(1); // '['
		Ok(SeqInspector { inner: self, first: true })
	}
	fn serialize_tuple_variant(self, _name: &'static str, _variant_index: u32, variant: &'static str, _len: usize) -> Result<Self::SerializeTupleVariant, InspectError> {
		self.add(1 + json_str_len(variant) + 2); // '{' + "variant" + ':' + '['
		if is_external_input_key(variant) {
			self.has_external_input = true;
		}
		Ok(TupleVariantInspector { inner: self, first: true })
	}
	fn serialize_map(self, _len: Option<usize>) -> Result<Self::SerializeMap, InspectError> {
		self.add(1); // '{'
		Ok(MapInspector {
			inner: self,
			first: true,
			pending_external_key: false,
		})
	}
	fn serialize_struct(self, _name: &'static str, _len: usize) -> Result<Self::SerializeStruct, InspectError> {
		self.add(1); // '{'
		Ok(StructInspector { inner: self, first: true })
	}
	fn serialize_struct_variant(self, _name: &'static str, _variant_index: u32, variant: &'static str, _len: usize) -> Result<Self::SerializeStructVariant, InspectError> {
		self.add(1 + json_str_len(variant) + 2); // '{' + "variant" + ':' + '{'
		if is_external_input_key(variant) {
			self.has_external_input = true;
		}
		Ok(StructVariantInspector { inner: self, first: true })
	}
}

struct SeqInspector<'a> {
	inner: &'a mut JsonInspector,
	first: bool,
}

impl SerializeSeq for SeqInspector<'_> {
	type Ok = ();
	type Error = InspectError;

	fn serialize_element<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), InspectError> {
		if !self.first {
			self.inner.add(1);
		}
		self.first = false;
		value.serialize(&mut *self.inner)
	}

	fn end(self) -> Result<(), InspectError> {
		self.inner.add(1); // ']'
		Ok(())
	}
}

impl SerializeTuple for SeqInspector<'_> {
	type Ok = ();
	type Error = InspectError;

	fn serialize_element<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), InspectError> {
		SerializeSeq::serialize_element(self, value)
	}

	fn end(self) -> Result<(), InspectError> {
		SerializeSeq::end(self)
	}
}

impl SerializeTupleStruct for SeqInspector<'_> {
	type Ok = ();
	type Error = InspectError;

	fn serialize_field<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), InspectError> {
		SerializeSeq::serialize_element(self, value)
	}

	fn end(self) -> Result<(), InspectError> {
		SerializeSeq::end(self)
	}
}

struct TupleVariantInspector<'a> {
	inner: &'a mut JsonInspector,
	first: bool,
}

impl SerializeTupleVariant for TupleVariantInspector<'_> {
	type Ok = ();
	type Error = InspectError;

	fn serialize_field<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), InspectError> {
		if !self.first {
			self.inner.add(1);
		}
		self.first = false;
		value.serialize(&mut *self.inner)
	}

	fn end(self) -> Result<(), InspectError> {
		self.inner.add(2); // ']}'
		Ok(())
	}
}

/// Zero-allocation serializer for JSON object keys, matching `serde_json`'s key serializer.
struct MapKeyInspector {
	bytes: u64,
	is_external: bool,
}

impl Serializer for &mut MapKeyInspector {
	type Ok = ();
	type Error = InspectError;
	type SerializeSeq = ser::Impossible<(), InspectError>;
	type SerializeTuple = ser::Impossible<(), InspectError>;
	type SerializeTupleStruct = ser::Impossible<(), InspectError>;
	type SerializeTupleVariant = ser::Impossible<(), InspectError>;
	type SerializeMap = ser::Impossible<(), InspectError>;
	type SerializeStruct = ser::Impossible<(), InspectError>;
	type SerializeStructVariant = ser::Impossible<(), InspectError>;

	fn serialize_bool(self, v: bool) -> Result<(), InspectError> {
		self.bytes = if v { 6 } else { 7 }; // "true" / "false"
		Ok(())
	}
	fn serialize_i8(self, v: i8) -> Result<(), InspectError> {
		self.bytes = 2 + json_display_len(v);
		Ok(())
	}
	fn serialize_i16(self, v: i16) -> Result<(), InspectError> {
		self.bytes = 2 + json_display_len(v);
		Ok(())
	}
	fn serialize_i32(self, v: i32) -> Result<(), InspectError> {
		self.bytes = 2 + json_display_len(v);
		Ok(())
	}
	fn serialize_i64(self, v: i64) -> Result<(), InspectError> {
		self.bytes = 2 + json_display_len(v);
		Ok(())
	}
	fn serialize_i128(self, v: i128) -> Result<(), InspectError> {
		self.bytes = 2 + json_display_len(v);
		Ok(())
	}
	fn serialize_u8(self, v: u8) -> Result<(), InspectError> {
		self.bytes = 2 + json_display_len(v);
		Ok(())
	}
	fn serialize_u16(self, v: u16) -> Result<(), InspectError> {
		self.bytes = 2 + json_display_len(v);
		Ok(())
	}
	fn serialize_u32(self, v: u32) -> Result<(), InspectError> {
		self.bytes = 2 + json_display_len(v);
		Ok(())
	}
	fn serialize_u64(self, v: u64) -> Result<(), InspectError> {
		self.bytes = 2 + json_display_len(v);
		Ok(())
	}
	fn serialize_u128(self, v: u128) -> Result<(), InspectError> {
		self.bytes = 2 + json_display_len(v);
		Ok(())
	}
	fn serialize_f32(self, _v: f32) -> Result<(), InspectError> {
		Err(InspectError)
	}
	fn serialize_f64(self, _v: f64) -> Result<(), InspectError> {
		Err(InspectError)
	}
	fn serialize_char(self, v: char) -> Result<(), InspectError> {
		let mut buf = [0u8; 4];
		self.bytes = json_str_len(v.encode_utf8(&mut buf));
		Ok(())
	}
	fn serialize_str(self, v: &str) -> Result<(), InspectError> {
		self.bytes = json_str_len(v);
		self.is_external = is_external_input_key(v);
		Ok(())
	}
	fn serialize_bytes(self, _v: &[u8]) -> Result<(), InspectError> {
		Err(InspectError)
	}
	fn serialize_none(self) -> Result<(), InspectError> {
		Err(InspectError)
	}
	fn serialize_some<T: ?Sized + Serialize>(self, value: &T) -> Result<(), InspectError> {
		value.serialize(self)
	}
	fn serialize_unit(self) -> Result<(), InspectError> {
		Err(InspectError)
	}
	fn serialize_unit_struct(self, _name: &'static str) -> Result<(), InspectError> {
		Err(InspectError)
	}
	fn serialize_unit_variant(self, _name: &'static str, _variant_index: u32, variant: &'static str) -> Result<(), InspectError> {
		self.serialize_str(variant)
	}
	fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _name: &'static str, value: &T) -> Result<(), InspectError> {
		value.serialize(self)
	}
	fn serialize_newtype_variant<T: ?Sized + Serialize>(self, _name: &'static str, _variant_index: u32, _variant: &'static str, _value: &T) -> Result<(), InspectError> {
		Err(InspectError)
	}
	fn serialize_seq(self, _len: Option<usize>) -> Result<Self::SerializeSeq, InspectError> {
		Err(InspectError)
	}
	fn serialize_tuple(self, _len: usize) -> Result<Self::SerializeTuple, InspectError> {
		Err(InspectError)
	}
	fn serialize_tuple_struct(self, _name: &'static str, _len: usize) -> Result<Self::SerializeTupleStruct, InspectError> {
		Err(InspectError)
	}
	fn serialize_tuple_variant(self, _name: &'static str, _variant_index: u32, _variant: &'static str, _len: usize) -> Result<Self::SerializeTupleVariant, InspectError> {
		Err(InspectError)
	}
	fn serialize_map(self, _len: Option<usize>) -> Result<Self::SerializeMap, InspectError> {
		Err(InspectError)
	}
	fn serialize_struct(self, _name: &'static str, _len: usize) -> Result<Self::SerializeStruct, InspectError> {
		Err(InspectError)
	}
	fn serialize_struct_variant(self, _name: &'static str, _variant_index: u32, _variant: &'static str, _len: usize) -> Result<Self::SerializeStructVariant, InspectError> {
		Err(InspectError)
	}
}

struct MapInspector<'a> {
	inner: &'a mut JsonInspector,
	first: bool,
	pending_external_key: bool,
}

impl SerializeMap for MapInspector<'_> {
	type Ok = ();
	type Error = InspectError;

	fn serialize_key<T: ?Sized + Serialize>(&mut self, key: &T) -> Result<(), InspectError> {
		if !self.first {
			self.inner.add(1); // ','
		}
		self.first = false;
		let mut key_inspector = MapKeyInspector { bytes: 0, is_external: false };
		key.serialize(&mut key_inspector)?;
		self.inner.add(key_inspector.bytes);
		self.inner.add(1); // ':'
		self.pending_external_key = key_inspector.is_external;
		Ok(())
	}

	fn serialize_value<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), InspectError> {
		let check_external = self.pending_external_key && !self.inner.has_external_input;
		self.pending_external_key = false;
		if check_external {
			let mut tracker = NullTrackingInspector::new(self.inner);
			value.serialize(&mut tracker)?;
			if !tracker.is_null {
				tracker.inner.has_external_input = true;
			}
		} else {
			value.serialize(&mut *self.inner)?;
		}
		Ok(())
	}

	fn end(self) -> Result<(), InspectError> {
		self.inner.add(1); // '}'
		Ok(())
	}
}

struct StructInspector<'a> {
	inner: &'a mut JsonInspector,
	first: bool,
}

impl SerializeStruct for StructInspector<'_> {
	type Ok = ();
	type Error = InspectError;

	fn serialize_field<T: ?Sized + Serialize>(&mut self, key: &'static str, value: &T) -> Result<(), InspectError> {
		if !self.first {
			self.inner.add(1); // ','
		}
		self.first = false;
		self.inner.add(json_str_len(key));
		self.inner.add(1); // ':'
		if !self.inner.has_external_input && is_external_input_key(key) {
			let mut tracker = NullTrackingInspector::new(self.inner);
			value.serialize(&mut tracker)?;
			if !tracker.is_null {
				tracker.inner.has_external_input = true;
			}
		} else {
			value.serialize(&mut *self.inner)?;
		}
		Ok(())
	}

	fn end(self) -> Result<(), InspectError> {
		self.inner.add(1); // '}'
		Ok(())
	}
}

struct StructVariantInspector<'a> {
	inner: &'a mut JsonInspector,
	first: bool,
}

impl SerializeStructVariant for StructVariantInspector<'_> {
	type Ok = ();
	type Error = InspectError;

	fn serialize_field<T: ?Sized + Serialize>(&mut self, key: &'static str, value: &T) -> Result<(), InspectError> {
		if !self.first {
			self.inner.add(1); // ','
		}
		self.first = false;
		self.inner.add(json_str_len(key));
		self.inner.add(1); // ':'
		if !self.inner.has_external_input && is_external_input_key(key) {
			let mut tracker = NullTrackingInspector::new(self.inner);
			value.serialize(&mut tracker)?;
			if !tracker.is_null {
				tracker.inner.has_external_input = true;
			}
		} else {
			value.serialize(&mut *self.inner)?;
		}
		Ok(())
	}

	fn end(self) -> Result<(), InspectError> {
		self.inner.add(2); // '}}'
		Ok(())
	}
}
