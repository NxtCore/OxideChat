use super::{GatewayInference, GatewayLimitError, GatewayRatePolicy};
use crate::types::{TokenEstimate, UnitEstimate};
use omniference::types::providers::openai::{OpenAIChatRequest, OpenAIResponsesRequestPayload};
use serde::de::{self, DeserializeSeed, Deserializer, MapAccess, SeqAccess, Visitor};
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
/// Output tokens reserved for every generated image.
const IMAGE_OUTPUT_TOKENS: u64 = 8_000;

#[derive(Clone, Copy, Debug)]
/// What a non-chat request is, as far as estimating it needs; its text fields are passed alongside.
pub enum MediaKind {
	/// `/embeddings`.
	Embeddings,
	/// `/rerank`, billed per search where the model has that rate.
	Rerank,
	/// `/ocr`, billed per page; the document is not text input.
	Ocr,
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
	/// Estimates text conservatively and reserves the model context for external input.
	///
	/// # Errors
	/// Returns [`GatewayLimitError::Misconfigured`] if a required output or context bound is absent.
	pub fn estimate_tokens(&self, body: &[u8], output_max: Option<u64>, choices: u64) -> Result<u64, GatewayLimitError> {
		Ok(self.estimate_split(body, output_max, choices)?.total())
	}

	/// Estimates input and output tokens separately so each can be priced.
	///
	/// # Errors
	/// Returns [`GatewayLimitError::Misconfigured`] if a required output or context bound is absent.
	pub fn estimate_split(&self, body: &[u8], output_max: Option<u64>, choices: u64) -> Result<TokenEstimate, GatewayLimitError> {
		let stats = PayloadStats {
			bytes: u64::try_from(body.len()).unwrap_or(u64::MAX),
			has_external_input: has_external_input(body),
		};
		self.estimate_split_from_stats(stats, output_max, choices)
	}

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
	/// each kind is billed by (one request, searches, audio seconds and tokens, characters, images).
	pub fn media_estimate(&self, policy: &GatewayRatePolicy, kind: MediaKind, fields: &Map<String, Value>) -> GatewayEstimate {
		let mut cached = None;
		self.media_estimate_cached(policy, kind, fields, &mut cached)
	}

	/// Like [`Self::media_estimate`], reusing inspected [`PayloadStats`] across fallback targets.
	pub fn media_estimate_cached(
		&self,
		policy: &GatewayRatePolicy,
		kind: MediaKind,
		fields: &Map<String, Value>,
		cached: &mut Option<PayloadStats>,
	) -> GatewayEstimate {
		let stats = *cached.get_or_insert_with(|| inspect_map(fields));
		let input = match kind {
			MediaKind::Decision => self.estimate_input_from_stats(stats),
			MediaKind::Ocr => Ok(0),
			_ => Ok(TokenEstimate::input_for_bytes(stats.bytes)),
		};
		let result = input.map(|input| media_tokens(kind, fields, input));
		GatewayEstimate {
			result,
			limited: policy.has_token_rules(),
		}
	}

	/// Bounds a Chat Completions request; the output maximum is applied only when token rules reserve it.
	pub fn chat_estimate(&self, policy: &GatewayRatePolicy, request: &mut OpenAIChatRequest) -> GatewayEstimate {
		let mut cached = None;
		self.chat_estimate_cached(policy, request, &mut cached)
	}

	/// Like [`Self::chat_estimate`], reusing inspected [`PayloadStats`] across fallback targets when the payload is unchanged.
	pub fn chat_estimate_cached(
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

	/// Bounds a Responses request; the output maximum is applied only when token rules reserve it.
	pub fn responses_estimate(&self, policy: &GatewayRatePolicy, request: &mut OpenAIResponsesRequestPayload) -> GatewayEstimate {
		let mut cached = None;
		self.responses_estimate_cached(policy, request, &mut cached)
	}

	/// Like [`Self::responses_estimate`], reusing inspected [`PayloadStats`] across fallback targets when the payload is unchanged.
	pub fn responses_estimate_cached(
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

	/// Bounds an Anthropic Messages request; the output maximum is applied only when token rules reserve it.
	pub fn messages_estimate(&self, policy: &GatewayRatePolicy, request: &mut Map<String, Value>) -> GatewayEstimate {
		let mut cached = None;
		self.messages_estimate_cached(policy, request, &mut cached)
	}

	/// Like [`Self::messages_estimate`], reusing inspected [`PayloadStats`] across fallback targets when the payload is unchanged.
	pub fn messages_estimate_cached(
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

/// Bounds one image the web chat image tool generates from a prompt and its input images.
#[must_use]
pub fn image_tool_estimate(prompt_bytes: u64, input_images: u64) -> TokenEstimate {
	media_tokens(MediaKind::Image { images: input_images }, &Map::new(), TokenEstimate::input_for_bytes(prompt_bytes))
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
		MediaKind::Embeddings | MediaKind::Decision => {}
		MediaKind::Rerank => units.searches = 1,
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

fn image_count(fields: &Map<String, Value>) -> u64 {
	let count = match fields.get("n") {
		Some(Value::Number(number)) => number.as_u64(),
		Some(Value::String(text)) => text.trim().parse().ok(),
		_ => None,
	};
	count.unwrap_or(1).max(1)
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

/// Streaming zero-DOM detector for non-null `EXTERNAL_INPUT_KEYS` in raw JSON bytes.
pub(crate) fn has_external_input(body: &[u8]) -> bool {
	let Ok(text) = std::str::from_utf8(body) else {
		return false;
	};
	if !EXTERNAL_INPUT_KEYS.iter().any(|key| text.contains(key)) {
		return false;
	}
	let mut de = serde_json::Deserializer::from_slice(body);
	let mut found = false;
	let seed = ExternalValueSeed {
		key_matches: false,
		found: &mut found,
	};
	seed.deserialize(&mut de).is_ok() && de.end().is_ok() && found
}

struct ExternalKeySeed;

impl<'de> DeserializeSeed<'de> for ExternalKeySeed {
	type Value = bool;

	fn deserialize<D: Deserializer<'de>>(self, deserializer: D) -> Result<bool, D::Error> {
		struct KeyVisitor;
		impl Visitor<'_> for KeyVisitor {
			type Value = bool;

			fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
				f.write_str("a JSON object key")
			}

			fn visit_str<E: de::Error>(self, v: &str) -> Result<bool, E> {
				Ok(is_external_input_key(v))
			}
		}
		deserializer.deserialize_str(KeyVisitor)
	}
}

struct ExternalValueSeed<'a> {
	key_matches: bool,
	found: &'a mut bool,
}

impl<'de> DeserializeSeed<'de> for ExternalValueSeed<'_> {
	type Value = ();

	fn deserialize<D: Deserializer<'de>>(self, deserializer: D) -> Result<(), D::Error> {
		deserializer.deserialize_any(ExternalValueVisitor {
			key_matches: self.key_matches,
			found: self.found,
		})
	}
}

struct ExternalValueVisitor<'a> {
	key_matches: bool,
	found: &'a mut bool,
}

impl<'de> Visitor<'de> for ExternalValueVisitor<'_> {
	type Value = ();

	fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		f.write_str("any valid JSON value")
	}

	fn visit_bool<E: de::Error>(self, _v: bool) -> Result<(), E> {
		if self.key_matches {
			*self.found = true;
		}
		Ok(())
	}
	fn visit_i64<E: de::Error>(self, _v: i64) -> Result<(), E> {
		if self.key_matches {
			*self.found = true;
		}
		Ok(())
	}
	fn visit_u64<E: de::Error>(self, _v: u64) -> Result<(), E> {
		if self.key_matches {
			*self.found = true;
		}
		Ok(())
	}
	fn visit_f64<E: de::Error>(self, _v: f64) -> Result<(), E> {
		if self.key_matches {
			*self.found = true;
		}
		Ok(())
	}
	fn visit_str<E: de::Error>(self, _v: &str) -> Result<(), E> {
		if self.key_matches {
			*self.found = true;
		}
		Ok(())
	}
	fn visit_unit<E: de::Error>(self) -> Result<(), E> {
		Ok(())
	}
	fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<(), A::Error> {
		if self.key_matches {
			*self.found = true;
		}
		while seq
			.next_element_seed(ExternalValueSeed {
				key_matches: false,
				found: self.found,
			})?
			.is_some()
		{}
		Ok(())
	}
	fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<(), A::Error> {
		if self.key_matches {
			*self.found = true;
		}
		while let Some(key_matches) = map.next_key_seed(ExternalKeySeed)? {
			map.next_value_seed(ExternalValueSeed {
				key_matches,
				found: self.found,
			})?;
		}
		Ok(())
	}
}
