use super::code::{self, SvgSource};
use super::plan::ImagePlan;
use super::rows::SourceResult;
use super::runs::NewResult;
use super::{
	IMAGE_RUN_METADATA_KEY, ImageAction, ImageArea, ImageModel, ImageOutput, ImageRun, ImageRunError, ImageRunResponse, StartImageRunRequest, get_images_for_user, image_usage_metadata, sanitize_svg,
	store_image_in,
};
use crate::i18n::{I18n, Language};
use crate::types::files::{FileError, FileStorage, IMAGE_RUN_SOURCE};
use crate::types::models::ModelListPublic;
use crate::types::{BudgetAdmission, BudgetError, BudgetSubject, JobState, TokenEstimate, image_estimate, image_routing_request};
use crate::utils::images::{detected_image_mime, safe_image_mime};
use futures_util::StreamExt;
use futures_util::future::join_all;
use omniference::adapters::{AdapterError, InferenceError};
use omniference::stream::StreamEvent;
use omniference::types::{ChatRequestIR, ImageInput, ImageOutput as ProviderImage, ImageRequestIR, Modality, ModelRef};
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::BTreeMap;
use std::io::Cursor;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::task::JoinHandle;
use uuid::Uuid;

/// Longest a run waits for one upstream request; large pictures of thinking models need several minutes.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(600);
/// Longest a request stays open, also after its run stopped waiting: its provider bills what it still finishes, and
/// only an answer that arrives is recorded.
const REQUEST_DEADLINE: Duration = Duration::from_secs(1800);
/// How often a run shows more of an SVG that is being written.
const PREVIEW_INTERVAL: Duration = Duration::from_millis(1500);
/// Output reserved for an SVG by a model without a known output limit.
const CODE_OUTPUT_TOKENS: u64 = 16_000;
/// How far the shapes of two pictures may be apart to count as the same.
const SHAPE_TOLERANCE: f64 = 0.03;
/// Longest provider message kept as the reason of a failed run.
const MAX_ERROR_CHARS: usize = 300;

/// Everything a started run needs, owned by its task.
struct Runner {
	state: Arc<JobState>,
	user_id: Uuid,
	run_id: Uuid,
	action: ImageAction,
	output: ImageOutput,
	/// What the user typed, which the guard checks; the plan's prompt may be a built-in one.
	prompt: String,
	plan: ImagePlan,
	target: ModelRef,
	model: ModelListPublic,
	/// A chat model, which writes the SVG as code.
	writes_code: bool,
	inputs: Vec<ImageInput>,
	source: Option<SourceResult>,
}

/// Why a run or one of its requests failed.
#[derive(Debug, thiserror::Error)]
enum RunFailure {
	/// The user reads this reason.
	#[error("{0}")]
	Shown(String),
	/// Only the server log explains it.
	#[error("logged")]
	Logged,
}

impl RunFailure {
	/// The reason `images.error.<key>`.
	fn translated(key: &str) -> Self {
		Self::Shown(message(key))
	}

	fn reason(&self) -> Option<&str> {
		match self {
			Self::Shown(reason) => Some(reason),
			Self::Logged => None,
		}
	}
}

/// What one upstream request returned.
type Answer = Result<Vec<ProviderImage>, RunFailure>;

impl ImageRun {
	/// Checks and stores a run and starts it in the background; its results appear once it is `done`.
	///
	/// # Errors
	///
	/// Returns an [`ImageRunError`] when the request is refused; nothing was sent to a model then.
	pub async fn start(state: &Arc<JobState>, user_id: &Uuid, request: StartImageRunRequest) -> Result<ImageRunResponse, ImageRunError> {
		let pool = &state.db;
		let model = ImageModel::list_for_user(pool, user_id, Some(&request.model_id)).await?.pop().ok_or(ImageRunError::ModelUnavailable)?;
		let source = match &request.source_id {
			Some(id) => Some(Self::source(pool, user_id, id).await?),
			None => None,
		};
		let plan = ImagePlan::new(&request, &model, source.as_ref().map(|source| source.kind))?;
		let target = crate::ai::resolve_model(&model.model.model_id).await.ok_or(ImageRunError::ModelUnavailable)?;
		let inputs = load_inputs(pool, user_id, source.as_ref(), &request.reference_ids).await?;
		FileStorage::check_room(pool, user_id).await?;
		let run_id = Self::insert(pool, user_id, &request, source.as_ref().map(|source| &source.root_id)).await?;
		let runner = Runner {
			state: Arc::clone(state),
			user_id: *user_id,
			run_id,
			action: request.action,
			output: request.output,
			prompt: request.prompt,
			plan,
			target,
			writes_code: model.writes_code,
			model: model.model,
			inputs,
			source,
		};
		let run = Self::find(pool, user_id, &run_id).await?;
		tokio::spawn(Language::current().scope(runner.run()));
		Ok(run)
	}
}

/// The pictures to send: the source first, then the references. An SVG source is left out, since image models read none.
async fn load_inputs(pool: &PgPool, user_id: &Uuid, source: Option<&SourceResult>, reference_ids: &[Uuid]) -> Result<Vec<ImageInput>, ImageRunError> {
	let mut ids: Vec<Uuid> = source.filter(|source| source.kind == ImageOutput::Image).map(|source| source.file_id).into_iter().collect();
	ids.extend(ImageRun::reference_files(pool, user_id, reference_ids).await?);
	let mut files = get_images_for_user(pool, &ids, *user_id)
		.await
		.map_err(|error| FileError::Storage(error.to_string()))?;
	ids.iter()
		.enumerate()
		.map(|(index, id)| {
			let (bytes, mime) = if ids[index + 1..].contains(id) { files.get(id).cloned() } else { files.remove(id) }.ok_or(ImageRunError::NotFound)?;
			let media_type = safe_image_mime(&bytes, &mime).ok_or(ImageRunError::Invalid)?;
			Ok(ImageInput {
				bytes,
				media_type: media_type.to_owned(),
			})
		})
		.collect()
}

fn message(key: &str) -> String {
	I18n::get().translate(&format!("images.error.{key}"), &None)
}

impl Runner {
	async fn run(mut self) {
		let run_id = self.run_id;
		if let Err(failure) = self.execute().await
			&& let Err(error) = ImageRun::fail(&self.state.db, &run_id, failure.reason()).await
		{
			tracing::error!(%error, %run_id, "failed to close an image run");
		}
	}

	/// Sends the run's requests and stores what they return.
	async fn execute(&mut self) -> Result<(), RunFailure> {
		let mut metadata = image_usage_metadata(&self.user_id, &self.model.id);
		metadata.insert(IMAGE_RUN_METADATA_KEY.to_string(), self.run_id.to_string());
		let answers = if self.writes_code { self.write(&metadata).await? } else { self.draw(&metadata).await? };
		let mut pictures = Vec::with_capacity(answers.len());
		let mut failure = None;
		for answer in answers {
			match answer {
				Ok(images) => pictures.extend(images),
				Err(error) => failure = Some(error),
			}
		}
		if pictures.is_empty() {
			return Err(failure.unwrap_or(RunFailure::Logged));
		}
		let mut note = failure.is_some().then_some("partial");
		if let Some(area) = self.plan.area {
			let original = std::mem::take(&mut self.inputs).into_iter().next().map(|input| input.bytes).unwrap_or_default();
			let shape_differs;
			(pictures, shape_differs) = tokio::task::spawn_blocking(move || pasted(area, &original, pictures)).await.ok().flatten().ok_or(RunFailure::Logged)?;
			note = note.or(shape_differs.then_some("area_shape"));
		}
		self.store(pictures, note).await.map_err(|error| {
			tracing::error!(%error, run_id = %self.run_id, "failed to store the results of an image run");
			RunFailure::Logged
		})
	}

	/// The answers of an image model, one per request. Image requests skip the engine's middlewares, so the guard and the
	/// provider allowlist are asked here.
	async fn draw(&mut self, metadata: &BTreeMap<String, String>) -> Result<Vec<Answer>, RunFailure> {
		if let Some(guard) = crate::ai::guard() {
			guard.check_image_prompt(&self.prompt, metadata).await.map_err(|error| described(&error.into()))?;
		}
		let raw_request = image_routing_request(&self.state.db, &self.model.provider.kind, metadata)
			.await
			.map_err(|error: AdapterError| described(&error.into()))?;
		let mask = self.mask().await?;
		let mut model = self.target.clone();
		model.provider.endpoint.timeout = u64::try_from(REQUEST_DEADLINE.as_millis()).ok();
		let request = ImageRequestIR {
			model,
			operation: self.plan.operation,
			prompt: self.plan.prompt.clone(),
			request_id: None,
			input_images: std::mem::take(&mut self.inputs),
			options: self.plan.options.clone(),
			mask,
			raw_request,
			metadata: metadata.clone(),
		};
		if self.plan.area.is_some() {
			self.inputs.extend(request.input_images.first().cloned());
		}
		let (last, rest) = self.plan.requests.split_last().ok_or(RunFailure::Logged)?;
		let mut requests = Vec::with_capacity(self.plan.requests.len());
		requests.extend(rest.iter().map(|count| self.send(*count, request.clone())));
		requests.push(self.send(*last, request));
		Ok(join_all(requests).await)
	}

	/// The SVGs a chat model writes, one per request. Its requests pass the engine's middlewares like any chat and name
	/// what the model reads as stored here, which an admin may have corrected.
	async fn write(&mut self, metadata: &BTreeMap<String, String>) -> Result<Vec<Answer>, RunFailure> {
		let source = match self.source.as_ref().filter(|source| source.kind == ImageOutput::Svg) {
			Some(source) => Some(Arc::new(self.svg_source(&source.file_id).await?)),
			None => None,
		};
		let inputs = std::mem::take(&mut self.inputs);
		let pictures = tokio::task::spawn_blocking(move || inputs.iter().map(code::readable_picture).collect::<Option<Vec<_>>>());
		let pictures = pictures.await.ok().flatten().ok_or_else(|| RunFailure::translated("invalid"))?;
		let messages = code::messages(self.action, &self.plan.prompt, source.as_deref(), &pictures);
		let requests = (0..self.plan.requests.len()).map(|index| {
			let mut request = ChatRequestIR {
				model: self.target.clone(),
				messages: messages.clone(),
				metadata: metadata.clone(),
				stream: true,
				..ChatRequestIR::default()
			};
			request.model.input_modalities = self.model.input_modalities.iter().filter_map(|code| Modality::from_code(code)).collect();
			self.write_one(request, source.clone(), index == 0)
		});
		Ok(join_all(requests).await)
	}

	async fn svg_source(&self, file_id: &Uuid) -> Result<SvgSource, RunFailure> {
		let files = get_images_for_user(&self.state.db, std::slice::from_ref(file_id), self.user_id).await.map_err(|error| {
			tracing::error!(%error, run_id = %self.run_id, "failed to load the SVG to change");
			RunFailure::Logged
		})?;
		let markup = files.get(file_id).and_then(|(bytes, _)| std::str::from_utf8(bytes).ok()).ok_or_else(|| RunFailure::translated("invalid_svg"))?;
		SvgSource::new(markup).ok_or_else(|| RunFailure::translated("svg_too_long"))
	}

	/// One chat request, with a budget reservation of its own; `previews` shows the drawing while it is written. Like
	/// [`Self::send`], it runs in a task that keeps the reservation, because most providers report the usage last.
	async fn write_one(&self, mut request: ChatRequestIR, source: Option<Arc<SvgSource>>, previews: bool) -> Answer {
		let bytes = crate::types::chat::runner::agent::prompt_bytes(&request.messages);
		let output = self.model.max_tokens.and_then(|tokens| u64::try_from(tokens).ok()).filter(|tokens| *tokens > 0).unwrap_or(CODE_OUTPUT_TOKENS);
		let admission = self.reserve(TokenEstimate::text(TokenEstimate::input_for_bytes(bytes), output)).await?;
		request.metadata.extend(admission.metadata());
		let reply = SvgReply {
			state: Arc::clone(&self.state),
			run_id: self.run_id,
			source,
			previews,
		};
		let answer = tokio::spawn(Language::current().scope(async move {
			let _held = admission;
			tokio::time::timeout(REQUEST_DEADLINE, reply.read(request)).await.unwrap_or_else(|_| Err(RunFailure::translated("timed_out")))
		}));
		let svg = self.wait(answer).await??;
		Ok(vec![ProviderImage {
			bytes: svg.into_bytes(),
			media_type: "image/svg+xml".to_owned(),
		}])
	}

	/// What a request's task returns. The task goes on when the run stops waiting for it.
	async fn wait<T>(&self, answer: JoinHandle<T>) -> Result<T, RunFailure> {
		match tokio::time::timeout(REQUEST_TIMEOUT, answer).await {
			Ok(Ok(answer)) => Ok(answer),
			Ok(Err(error)) => {
				tracing::error!(%error, run_id = %self.run_id, "image request task failed");
				Err(RunFailure::Logged)
			}
			Err(_) => Err(RunFailure::translated("timed_out")),
		}
	}

	/// The mask to send, if the model takes one.
	async fn mask(&self) -> Result<Option<ImageInput>, RunFailure> {
		let (Some(area), Some(first)) = (self.plan.area.filter(|_| self.plan.mask), self.inputs.first()) else {
			return Ok(None);
		};
		let size = dimensions(&first.bytes).filter(|size| code::within_pixel_limit(*size)).ok_or_else(|| RunFailure::translated("invalid"))?;
		match tokio::task::spawn_blocking(move || area.mask(size)).await {
			Ok(Ok(mask)) => Ok(Some(mask)),
			failed => {
				tracing::error!(?failed, "failed to draw an image mask");
				Err(RunFailure::Logged)
			}
		}
	}

	/// One upstream request for `count` images, with a budget reservation of its own. It runs in a task that keeps the
	/// reservation, so a request the run no longer waits for is still charged when its answer arrives.
	async fn send(&self, count: u32, mut request: ImageRequestIR) -> Answer {
		let admission = self
			.reserve(image_estimate(request.prompt.len() as u64, request.input_images.len() as u64, count))
			.await?;
		request.metadata.extend(admission.metadata());
		request.options.n = (count > 1).then_some(count);
		let answer = tokio::spawn(async move {
			let _held = admission;
			crate::ai::get().image(request).await
		});
		self.wait(answer).await?.map(|response| response.images).map_err(|error| {
			tracing::warn!(%error, run_id = %self.run_id, model = %self.model.model_id, "image request failed");
			described(&error)
		})
	}

	async fn reserve(&self, estimate: TokenEstimate) -> Result<BudgetAdmission, RunFailure> {
		self.state
			.budget_ledger
			.reserve_for_model(&self.state.db, BudgetSubject::user(self.user_id), &self.model.id, estimate)
			.await
			.map_err(|error| match error {
				BudgetError::Exceeded => RunFailure::translated("budget_exceeded"),
				error => {
					tracing::error!(%error, "failed to check the budget of an image run");
					RunFailure::Logged
				}
			})
	}

	/// Stores the pictures, which were paid for, even when they take the user over the storage quota, but not when the
	/// user deleted the run meanwhile. `note` is the reason `images.error.<note>` shown with them.
	async fn store(&self, pictures: Vec<ProviderImage>, note: Option<&str>) -> Result<(), ImageRunError> {
		let mut tx = self.state.db.begin().await?;
		if !ImageRun::lock(&mut tx, &self.user_id, &self.run_id).await? {
			return Ok(());
		}
		let mut stored = Vec::with_capacity(pictures.len());
		for picture in pictures {
			stored.extend(self.store_picture(&mut tx, picture).await?);
		}
		if stored.is_empty() {
			return Err(ImageRunError::Invalid);
		}
		let missing_svg = self.output == ImageOutput::Svg && stored.iter().any(|picture| picture.kind != ImageOutput::Svg);
		let problem = if missing_svg {
			Some(message("svg_missing"))
		} else if self.action == ImageAction::Layers && stored.len() == 1 {
			Some(message("layers_missing"))
		} else {
			note.map(message)
		};
		ImageRun::finish(&mut tx, &self.run_id, &self.results(stored), problem.as_deref()).await?;
		tx.commit().await?;
		Ok(())
	}

	/// `None` for a picture that is neither a readable image nor an SVG.
	async fn store_picture(&self, tx: &mut Transaction<'_, Postgres>, picture: ProviderImage) -> Result<Option<NewResult>, ImageRunError> {
		let is_svg = picture.is_svg();
		let read = tokio::task::spawn_blocking(move || read_picture(picture.bytes, is_svg)).await.ok().flatten();
		let Some((bytes, mime, (width, height))) = read else {
			tracing::warn!(run_id = %self.run_id, is_svg, "image provider returned an unreadable picture");
			return Ok(None);
		};
		let file = store_image_in(tx, &bytes, mime, Some(self.user_id), Some(IMAGE_RUN_SOURCE))
			.await
			.map_err(|error| FileError::Storage(error.to_string()))?;
		Ok(Some(NewResult {
			file_id: file.id,
			kind: if is_svg { ImageOutput::Svg } else { ImageOutput::Image },
			width,
			height,
			layer_ids: Vec::new(),
		}))
	}

	/// One result per picture; the layers of a split picture are one result that shows the picture they were split from.
	fn results(&self, pictures: Vec<NewResult>) -> Vec<NewResult> {
		if let (ImageAction::Layers, [first, _, ..], Some(source)) = (self.action, pictures.as_slice(), &self.source) {
			return vec![NewResult {
				file_id: source.file_id,
				kind: ImageOutput::Image,
				width: first.width,
				height: first.height,
				layer_ids: pictures.iter().map(|picture| picture.file_id).collect(),
			}];
		}
		pictures
	}
}

/// A chat model's reply with an SVG, read by a task that may outlive its run.
struct SvgReply {
	state: Arc<JobState>,
	run_id: Uuid,
	source: Option<Arc<SvgSource>>,
	previews: bool,
}

impl SvgReply {
	async fn read(self, request: ChatRequestIR) -> Result<String, RunFailure> {
		let model = request.model.model_id.clone();
		let mut stream = crate::ai::get().chat(request).await.map_err(|error| {
			tracing::warn!(%error, run_id = %self.run_id, model, "SVG request failed");
			described(&error)
		})?;
		let mut reply = String::new();
		let mut shown = Instant::now();
		while let Some(event) = stream.next().await {
			match event {
				StreamEvent::TextDelta { content } => reply.push_str(&content),
				StreamEvent::Error { code, message } => {
					tracing::warn!(%code, %message, run_id = %self.run_id, model, "SVG request failed");
					return Err(RunFailure::Logged);
				}
				StreamEvent::Done => break,
				_ => {}
			}
			if self.previews && shown.elapsed() >= PREVIEW_INTERVAL {
				self.show_preview(reply.clone()).await;
				shown = Instant::now();
			}
		}
		self.parse(code::finished_svg, reply).await.ok_or_else(|| RunFailure::translated("no_svg"))
	}

	async fn show_preview(&self, reply: String) {
		let Some(preview) = self.parse(code::unfinished_svg, reply).await else {
			return;
		};
		if let Err(error) = ImageRun::show_preview(&self.state.db, &self.run_id, &preview).await {
			tracing::warn!(%error, run_id = %self.run_id, "failed to show a preview");
		}
	}

	/// The SVG `find` sees in `reply`, on a thread that may block: a drawing with embedded pictures is large.
	async fn parse(&self, find: fn(&str, Option<&SvgSource>) -> Option<String>, reply: String) -> Option<String> {
		let source = self.source.clone();
		tokio::task::spawn_blocking(move || find(&reply, source.as_deref())).await.ok().flatten()
	}
}

/// The answers of a model with only `area` taken from them, and whether one has another shape than the original, which
/// can shift what it changed; `None` when one cannot be read.
fn pasted(area: ImageArea, original: &[u8], answers: Vec<ProviderImage>) -> Option<(Vec<ProviderImage>, bool)> {
	let size = dimensions(original)?;
	let shape_differs = answers.iter().filter_map(|answer| dimensions(&answer.bytes)).any(|answer| shapes_differ(size, answer));
	let pictures = answers
		.into_iter()
		.map(|answer| {
			Some(ProviderImage {
				bytes: area
					.paste(original, &answer.bytes)
					.inspect_err(|error| tracing::warn!(%error, "failed to put a changed area into its picture"))
					.ok()?,
				media_type: "image/png".to_owned(),
			})
		})
		.collect::<Option<_>>()?;
	Some((pictures, shape_differs))
}

/// The bytes to store for a provider's picture, their type and size.
fn read_picture(bytes: Vec<u8>, is_svg: bool) -> Option<(Vec<u8>, &'static str, (i32, i32))> {
	if is_svg {
		let svg = sanitize_svg(std::str::from_utf8(&bytes).ok()?)?;
		return Some((svg.markup.into_bytes(), "image/svg+xml", (svg.width, svg.height)));
	}
	let mime = detected_image_mime(&bytes)?;
	let (width, height) = dimensions(&bytes)?;
	Some((bytes, mime, (i32::try_from(width).ok()?, i32::try_from(height).ok()?)))
}

fn dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
	image::ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?.into_dimensions().ok().filter(|(width, height)| *width > 0 && *height > 0)
}

/// Whether two sizes differ in shape by more than the rounding of models that only draw certain sizes.
#[must_use]
pub fn shapes_differ((width, height): (u32, u32), (other_width, other_height): (u32, u32)) -> bool {
	let ratio = f64::from(width) * f64::from(other_height) / (f64::from(height) * f64::from(other_width));
	(ratio - 1.0).abs() > SHAPE_TOLERANCE
}

/// What the user may read about a failed request: a policy's refusal, or why the provider refused this prompt or
/// picture. Other provider errors concern the installation and stay in the log.
fn described(error: &InferenceError) -> RunFailure {
	let text = match error {
		InferenceError::Forbidden { message, .. } => message,
		InferenceError::Provider {
			message,
			http_status: Some(400 | 422),
			..
		} => message,
		InferenceError::Timeout => return RunFailure::translated("timed_out"),
		_ => return RunFailure::Logged,
	};
	RunFailure::Shown(text.chars().take(MAX_ERROR_CHARS).collect())
}
