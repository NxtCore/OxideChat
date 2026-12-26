use super::{ImageAbilities, ImageAction, ImageModelResponse, ImageOutput};
use crate::types::models::{Model, ModelListPublic};
use omniference::types::{ImageSupport, ImageTool, Protocol};
use sqlx::PgPool;
use sqlx::types::Json;
use std::collections::{BTreeMap, HashMap};
use uuid::Uuid;

const EDITING_CAPABILITY: &str = "IMAGE_EDITING";
/// The size the "Enlarge" action asks for.
pub(super) const UPSCALE_RESOLUTION: &str = "4K";

/// Most pictures a chat model gets to draw an SVG from.
const MAX_CHAT_PICTURES: u32 = 4;

/// A model a user may make images with: an image model with the options its provider or the catalog lists, or a chat
/// model, which writes SVGs as code.
#[derive(Debug, Clone)]
pub struct ImageModel {
	pub model: ModelListPublic,
	pub support: ImageSupport,
	pub writes_code: bool,
}

struct ImageModelRow {
	id: Uuid,
	support: Option<Json<ImageSupport>>,
	writes_code: bool,
}

impl ImageModel {
	/// A model with what it stands for here: `support` as stored at the last sync, `None` when no list knows it.
	#[must_use]
	pub fn new(model: ModelListPublic, support: Option<ImageSupport>, writes_code: bool) -> Self {
		let has = |values: &[String], wanted: &str| values.iter().any(|value| value.eq_ignore_ascii_case(wanted));
		let support = if writes_code {
			ImageSupport {
				output_formats: vec!["svg".to_owned()],
				max_input_images: has(&model.input_modalities, "IMAGE").then_some(MAX_CHAT_PICTURES),
				..ImageSupport::default()
			}
		} else {
			support.unwrap_or_else(|| ImageSupport {
				max_input_images: has(&model.capabilities, EDITING_CAPABILITY).then_some(1),
				..ImageSupport::default()
			})
		};
		Self { model, support, writes_code }
	}

	/// The enabled models the user's teams allow, by name; only `model_id` when it is set. A model without stored
	/// options is an image model when an admin says that it returns pictures and its provider serves image requests.
	/// `OpenRouter` lists every model its image route serves, so its others only chat.
	///
	/// # Errors
	///
	/// Returns the database error when a query fails.
	pub async fn list_for_user(pool: &PgPool, user_id: &Uuid, model_id: Option<&Uuid>) -> Result<Vec<Self>, sqlx::Error> {
		let rows = sqlx::query_as!(
			ImageModelRow,
			r#"
			SELECT m.id, m.image_support AS "support: Json<ImageSupport>", serves.chat AS "writes_code!"
			FROM models m
			JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_configs c ON c.model_id = m.id AND c.owner_id IS NULL
			CROSS JOIN LATERAL (
				SELECT COALESCE(c.output_modalities, m.output_modalities, '[]'::jsonb) AS outputs, COALESCE(c.capabilities, m.capabilities, '[]'::jsonb) AS capabilities
			) has
			CROSS JOIN LATERAL (
				SELECT model_serves_chat(has.capabilities, has.outputs) AS chat,
				       (m.image_support IS NOT NULL OR (c.output_modalities IS NOT NULL AND p.kind <> 'OPENROUTER'))
				           AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(has.outputs) AS modality(value) WHERE LOWER(modality.value) = 'image') AS image
			) serves
			WHERE m.is_enabled AND p.is_enabled AND p.owner_id IS NULL
			  AND ($1::uuid IS NULL OR m.id = $1)
			  AND (serves.chat OR serves.image)
			"#,
			model_id
		)
		.fetch_all(pool)
		.await?;
		let ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
		let mut rows: HashMap<Uuid, ImageModelRow> = rows.into_iter().map(|row| (row.id, row)).collect();
		let mut models: Vec<Self> = Vec::with_capacity(ids.len());
		for (model, allowed) in Model::list_public_for_user_by_ids(pool, user_id, &ids).await? {
			let Some(row) = rows.remove(&model.id).filter(|_| allowed) else {
				continue;
			};
			if row.support.is_none() && !row.writes_code && !serves_images(&model.provider.name).await {
				continue;
			}
			models.push(Self::new(model, row.support.map(|Json(support)| support), row.writes_code));
		}
		models.sort_by_key(|entry| entry.model.display_name.to_lowercase());
		Ok(models)
	}

	/// The models of [`Self::list_for_user`] that can do something here, with what they can do and usually cost. Always
	/// all of them: the page picks the model for an action itself and searches the list it holds.
	///
	/// # Errors
	///
	/// Returns the database error when a query fails.
	pub async fn list(pool: &PgPool, user_id: &Uuid) -> Result<Vec<ImageModelResponse>, sqlx::Error> {
		let mut models = Self::list_for_user(pool, user_id, None).await?;
		Model::mark_budget_blocked(pool, *user_id, models.iter_mut().map(|entry| &mut entry.model)).await;
		let ids: Vec<Uuid> = models.iter().map(|entry| entry.model.id).collect();
		let mut costs = Self::usual_costs(pool, &ids).await?;
		Ok(models
			.into_iter()
			.map(|entry| ImageModelResponse {
				image: ImageAbilities {
					usual_costs: costs.remove(&entry.model.id).unwrap_or_default(),
					..entry.abilities()
				},
				model: entry.model,
			})
			.filter(|entry| !entry.image.actions.is_empty())
			.collect())
	}

	/// What the page offers for this model. A model that takes a picture can turn it into the output it makes, and
	/// change a part of it, since the rest is put back; a model without a prompt does only what it is made for.
	#[must_use]
	pub fn abilities(&self) -> ImageAbilities {
		let support = &self.support;
		let prompted = support.tool.is_none();
		let reads = support.max_input_images.unwrap_or(0) > 0;
		let svg = support.output_formats.iter().any(|format| format == "svg");
		let image = support.output_formats.is_empty() || support.output_formats.iter().any(|format| format != "svg");
		let clears = support.backgrounds.iter().any(|background| background == "transparent");
		let actions = [
			(ImageAction::Generate, prompted && support.min_input_images.unwrap_or(0) == 0),
			(ImageAction::Change, prompted && (reads || self.writes_code)),
			(ImageAction::Area, prompted && reads && image),
			(ImageAction::Vectorize, prompted && reads && svg),
			(ImageAction::Layers, support.layers),
			(ImageAction::Transparent, if prompted { reads && clears } else { support.tool == Some(ImageTool::RemoveBackground) }),
			(ImageAction::Upscale, support.upscale_resolutions.iter().any(|size| size == UPSCALE_RESOLUTION)),
		];
		let outputs = [(ImageOutput::Image, image), (ImageOutput::Svg, svg)];
		// Leaving an option out already lets the model choose.
		let choices = |values: &[String]| values.iter().filter(|value| *value != "auto").cloned().collect();
		ImageAbilities {
			outputs: outputs.into_iter().filter_map(|(output, offered)| offered.then_some(output)).collect(),
			actions: actions.into_iter().filter_map(|(action, offered)| offered.then_some(action)).collect(),
			aspect_ratios: choices(&support.aspect_ratios),
			resolutions: choices(&support.resolutions),
			qualities: choices(&support.qualities),
			max_references: support.max_input_images.unwrap_or(0),
			writes_code: self.writes_code,
			usual_costs: BTreeMap::new(),
		}
	}

	async fn usual_costs(pool: &PgPool, model_ids: &[Uuid]) -> Result<HashMap<Uuid, BTreeMap<ImageAction, f64>>, sqlx::Error> {
		let rows = sqlx::query!(
			r#"
			SELECT r.model_id AS "model_id!", r.action AS "action!: ImageAction", (SUM(c.cost) / SUM(n.results))::float8 AS "cost!"
			FROM image_runs r
			CROSS JOIN LATERAL (SELECT SUM(cost_total) AS cost FROM usage_events WHERE image_run_id = r.id) c
			CROSS JOIN LATERAL (SELECT COUNT(*) AS results FROM image_results WHERE run_id = r.id) n
			WHERE r.model_id = ANY($1) AND r.created_at > NOW() - INTERVAL '30 days' AND c.cost > 0 AND n.results > 0
			GROUP BY r.model_id, r.action
			"#,
			model_ids
		)
		.fetch_all(pool)
		.await?;
		let mut costs: HashMap<Uuid, BTreeMap<ImageAction, f64>> = HashMap::new();
		for row in rows {
			costs.entry(row.model_id).or_default().insert(row.action, row.cost);
		}
		Ok(costs)
	}
}

/// Whether the running engine can send image requests to `provider`; `true` before the engine starts.
async fn serves_images(provider: &str) -> bool {
	crate::ai::registered_provider(provider).await.is_none_or(|provider| provider.route(Protocol::Images).is_some())
}
