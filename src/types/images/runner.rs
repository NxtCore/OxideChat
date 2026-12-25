use super::plan::ImagePlan;
use super::runs::{NewResult, SourceResult};
use super::{IMAGE_RUN_METADATA_KEY, ImageAction, ImageModel, ImageOutput, ImageRun, ImageRunError, ImageRunResponse, StartImageRunRequest, get_images_for_user, sanitize_svg, store_image_in};
use crate::i18n::{I18n, Language};
use crate::types::files::{FileError, FileStorage, IMAGE_RUN_SOURCE};
use crate::types::models::ModelListPublic;
use crate::types::{BUDGET_RESERVATION_METADATA_KEY, BudgetAdmission, BudgetError, BudgetSubject, JobState, image_estimate, image_provider_field};
use crate::utils::images::{detected_image_mime, safe_image_mime};
use futures_util::future::join_all;
use omniference::adapters::{AdapterError, InferenceError};
use omniference::types::{ImageInput, ImageOutput as ProviderImage, ImageRequestIR, ModelRef};
use serde_json::{Map, Value};
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::BTreeMap;
use std::io::Cursor;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

/// Longest one upstream request may take; large pictures of thinking models need several minutes.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(600);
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
	inputs: Vec<ImageInput>,
	source: Option<SourceResult>,
}

/// A stored picture of a run.
struct StoredPicture {
	file_id: Uuid,
	kind: ImageOutput,
	width: i32,
	height: i32,
}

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
			model: model.model,
			inputs,
			source,
		};
		tokio::spawn(Language::current().scope(runner.run()));
		Self::find(pool, user_id, &run_id).await
	}
}

/// The pictures to send: the source first, then the references. An SVG source is left out, since image models read none.
async fn load_inputs(pool: &PgPool, user_id: &Uuid, source: Option<&SourceResult>, reference_ids: &[Uuid]) -> Result<Vec<ImageInput>, ImageRunError> {
	let mut ids: Vec<Uuid> = source.filter(|source| source.kind == ImageOutput::Image).map(|source| source.file_id).into_iter().collect();
	ids.extend(ImageRun::reference_files(pool, user_id, reference_ids).await?);
	let files = get_images_for_user(pool, &ids, *user_id).await.map_err(|error| FileError::Storage(error.to_string()))?;
	ids.iter()
		.map(|id| {
			let (bytes, mime) = files.get(id).ok_or(ImageRunError::NotFound)?;
			let media_type = safe_image_mime(bytes, mime).ok_or(ImageRunError::Invalid)?;
			Ok(ImageInput {
				bytes: bytes.clone(),
				media_type: media_type.to_owned(),
			})
		})
		.collect()
}

fn message(key: &str) -> String {
	I18n::get().translate(&format!("images.error.{key}"), &None)
}

impl Runner {
	async fn run(self) {
		let (state, run_id) = (Arc::clone(&self.state), self.run_id);
		if let Err(reason) = self.execute().await
			&& let Err(error) = ImageRun::fail(&state.db, &run_id, reason.as_deref()).await
		{
			tracing::error!(%error, %run_id, "failed to close an image run");
		}
	}

	/// Sends the run's requests and stores what they return. The error is what the user reads, `None` for one that
	/// only the server log explains.
	async fn execute(mut self) -> Result<(), Option<String>> {
		let metadata = BTreeMap::from([
			("oxide_user_id".to_string(), self.user_id.to_string()),
			("oxide_model_id".to_string(), self.model.id.to_string()),
			("oxide_request_type".to_string(), "image".to_string()),
			(IMAGE_RUN_METADATA_KEY.to_string(), self.run_id.to_string()),
		]);
		if let Some(guard) = crate::ai::guard() {
			guard.check_image_prompt(&self.prompt, &metadata).await.map_err(|error| described(&error.into()))?;
		}
		let field = image_provider_field(&self.state.db, &self.model.provider.kind, &metadata, None)
			.await
			.map_err(|error: AdapterError| described(&error.into()))?;
		let raw_request = field.map(|field| Map::from_iter([("provider".to_string(), field)]));
		let mask = self.mask().await?;

		let answers = join_all(self.plan.requests.iter().map(|count| self.send(*count, &metadata, raw_request.clone(), mask.clone()))).await;
		let mut pictures = Vec::with_capacity(answers.len());
		let mut failure = None;
		for answer in answers {
			match answer {
				Ok(images) => pictures.extend(images),
				Err(error) => failure = Some(error),
			}
		}
		if pictures.is_empty() {
			return Err(failure.flatten());
		}
		let partial = failure.is_some();
		self.inputs = Vec::new();
		self.store(pictures, partial).await.map_err(|error| {
			tracing::error!(%error, run_id = %self.run_id, "failed to store the results of an image run");
			None
		})
	}

	async fn mask(&self) -> Result<Option<ImageInput>, Option<String>> {
		let (Some((area, kind)), Some(first)) = (self.plan.mask, self.inputs.first()) else {
			return Ok(None);
		};
		let size = dimensions(&first.bytes).ok_or_else(|| Some(message("invalid")))?;
		let mask = tokio::task::spawn_blocking(move || area.mask(size, kind)).await;
		match mask {
			Ok(Ok(mask)) => Ok(Some(mask)),
			failed => {
				tracing::error!(?failed, "failed to draw an image mask");
				Err(None)
			}
		}
	}

	/// One upstream request for `count` images, with a budget reservation of its own.
	async fn send(&self, count: u32, metadata: &BTreeMap<String, String>, raw_request: Option<Map<String, Value>>, mask: Option<ImageInput>) -> Result<Vec<ProviderImage>, Option<String>> {
		let admission = self.reserve(count).await?;
		let mut metadata = metadata.clone();
		if let Some(reservation) = &admission.reservation {
			metadata.insert(BUDGET_RESERVATION_METADATA_KEY.to_string(), reservation.id.to_string());
		}
		let mut options = self.plan.options.clone();
		options.n = (count > 1).then_some(count);
		let request = ImageRequestIR {
			model: self.target.clone(),
			operation: self.plan.operation,
			prompt: self.plan.prompt.clone(),
			request_id: None,
			input_images: self.inputs.clone(),
			options,
			mask,
			raw_request,
			metadata,
		};
		match tokio::time::timeout(REQUEST_TIMEOUT, crate::ai::get().image(request)).await {
			Ok(Ok(response)) => Ok(response.images),
			Ok(Err(error)) => {
				tracing::warn!(%error, run_id = %self.run_id, model = %self.model.model_id, "image request failed");
				Err(described(&error))
			}
			Err(_) => Err(Some(message("timed_out"))),
		}
	}

	async fn reserve(&self, count: u32) -> Result<BudgetAdmission, Option<String>> {
		let estimate = image_estimate(self.plan.prompt.len() as u64, self.inputs.len() as u64, count);
		self.state
			.budget_ledger
			.reserve_for_model(&self.state.db, BudgetSubject::user(self.user_id), &self.model.id, estimate)
			.await
			.map_err(|error| match error {
				BudgetError::Exceeded => Some(message("budget_exceeded")),
				error => {
					tracing::error!(%error, "failed to check the budget of an image run");
					None
				}
			})
	}

	/// Stores the pictures, which were paid for, even when they take the user over the storage quota.
	async fn store(&self, pictures: Vec<ProviderImage>, partial: bool) -> Result<(), ImageRunError> {
		let mut tx = self.state.db.begin().await?;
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
		} else {
			partial.then(|| message("partial"))
		};
		ImageRun::finish(&mut tx, &self.run_id, &self.results(&stored), problem.as_deref()).await?;
		tx.commit().await?;
		Ok(())
	}

	/// `None` for a picture that is neither a readable image nor an SVG.
	async fn store_picture(&self, tx: &mut Transaction<'_, Postgres>, picture: ProviderImage) -> Result<Option<StoredPicture>, ImageRunError> {
		let is_svg = picture.is_svg();
		let read = tokio::task::spawn_blocking(move || read_picture(picture.bytes, is_svg)).await.ok().flatten();
		let Some((bytes, mime, (width, height))) = read else {
			tracing::warn!(run_id = %self.run_id, is_svg, "image provider returned an unreadable picture");
			return Ok(None);
		};
		let file = store_image_in(tx, &bytes, mime, Some(self.user_id), Some(IMAGE_RUN_SOURCE))
			.await
			.map_err(|error| FileError::Storage(error.to_string()))?;
		Ok(Some(StoredPicture {
			file_id: file.id,
			kind: if is_svg { ImageOutput::Svg } else { ImageOutput::Image },
			width,
			height,
		}))
	}

	/// One result per picture; the layers of a split picture are one result that shows the picture they were split from.
	fn results(&self, pictures: &[StoredPicture]) -> Vec<NewResult> {
		if let (ImageAction::Layers, [first, _, ..], Some(source)) = (self.action, pictures, &self.source) {
			return vec![NewResult {
				file_id: source.file_id,
				kind: ImageOutput::Image,
				width: first.width,
				height: first.height,
				layer_ids: pictures.iter().map(|picture| picture.file_id).collect(),
			}];
		}
		pictures
			.iter()
			.map(|picture| NewResult {
				file_id: picture.file_id,
				kind: picture.kind,
				width: picture.width,
				height: picture.height,
				layer_ids: Vec::new(),
			})
			.collect()
	}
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

/// What the user may read about a failed request: a policy's refusal, or why the provider refused this prompt or
/// picture. Other provider errors concern the installation and stay in the log.
fn described(error: &InferenceError) -> Option<String> {
	let text = match error {
		InferenceError::Forbidden { message, .. } => message,
		InferenceError::Provider {
			message,
			http_status: Some(400 | 422),
			..
		} => message,
		InferenceError::Timeout => return Some(message("timed_out")),
		_ => return None,
	};
	Some(text.chars().take(MAX_ERROR_CHARS).collect())
}
