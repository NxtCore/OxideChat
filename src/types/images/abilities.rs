use super::{ImageAbilities, ImageAction, ImageModelParams, ImageModelResponse, ImageOutput};
use crate::types::models::{Model, ModelListPublic};
use omniference::types::ImageSupport;
use sqlx::PgPool;
use sqlx::types::Json;
use std::collections::{BTreeMap, HashMap};
use uuid::Uuid;

const EDITING_CAPABILITY: &str = "IMAGE_EDITING";
/// The size the "Enlarge" action asks for.
pub(super) const UPSCALE_RESOLUTION: &str = "4K";

/// An image model a user may use, with the options its provider or the catalog lists; without a list it only generates
/// and changes pictures.
#[derive(Debug, Clone)]
pub struct ImageModel {
	pub model: ModelListPublic,
	pub support: Option<ImageSupport>,
}

struct ImageModelRow {
	id: Uuid,
	support: Option<Json<ImageSupport>>,
}

impl ImageModel {
	/// The enabled image models the user's teams allow, by name; only `model_id` when it is set. `OpenRouter` lists the
	/// options of every model its image route serves, so its other models with image output are chat models.
	///
	/// # Errors
	///
	/// Returns the database error when a query fails.
	pub async fn list_for_user(pool: &PgPool, user_id: &Uuid, model_id: Option<&Uuid>) -> Result<Vec<Self>, sqlx::Error> {
		let rows = sqlx::query_as!(
			ImageModelRow,
			r#"
			SELECT m.id, m.image_support AS "support: Json<ImageSupport>"
			FROM models m
			JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_configs c ON c.model_id = m.id AND c.owner_id IS NULL
			WHERE m.is_enabled AND p.is_enabled AND p.owner_id IS NULL
			  AND ($1::uuid IS NULL OR m.id = $1)
			  AND (m.image_support IS NOT NULL OR p.kind <> 'OPENROUTER')
			  AND EXISTS (
				  SELECT 1 FROM jsonb_array_elements_text(COALESCE(c.output_modalities, m.output_modalities, '[]'::jsonb)) AS modality(value)
				  WHERE LOWER(modality.value) = 'image'
			  )
			"#,
			model_id
		)
		.fetch_all(pool)
		.await?;
		let ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
		let mut support: HashMap<Uuid, Option<ImageSupport>> = rows.into_iter().map(|row| (row.id, row.support.map(|Json(support)| support))).collect();
		let mut models: Vec<Self> = Model::list_public_for_user_by_ids(pool, user_id, &ids)
			.await?
			.into_iter()
			.filter(|(_, allowed)| *allowed)
			.map(|(model, _)| Self {
				support: support.remove(&model.id).flatten(),
				model,
			})
			.collect();
		models.sort_by_key(|entry| entry.model.display_name.to_lowercase());
		Ok(models)
	}

	/// The models of [`Self::list_for_user`] that match `params`, with what they can do and usually cost.
	///
	/// # Errors
	///
	/// Returns the database error when a query fails.
	pub async fn search(pool: &PgPool, user_id: &Uuid, params: &ImageModelParams) -> Result<Vec<ImageModelResponse>, sqlx::Error> {
		let query = params.query.as_deref().map(|query| query.trim().to_lowercase()).unwrap_or_default();
		let mut models = Self::list_for_user(pool, user_id, None).await?;
		Model::mark_budget_blocked(pool, *user_id, models.iter_mut().map(|entry| &mut entry.model)).await;
		let ids: Vec<Uuid> = models.iter().map(|entry| entry.model.id).collect();
		let mut costs = Self::usual_costs(pool, &ids).await?;
		Ok(models
			.into_iter()
			.filter(|entry| {
				(entry.model.display_name.to_lowercase().contains(&query) || entry.model.model_id.to_lowercase().contains(&query))
					&& (!params.is_favorite.unwrap_or(false) || entry.model.is_favorite)
					&& params.provider_id.is_none_or(|id| entry.model.provider.id == id)
			})
			.map(|entry| ImageModelResponse {
				image: ImageAbilities {
					usual_costs: costs.remove(&entry.model.id).unwrap_or_default(),
					..entry.abilities()
				},
				model: entry.model,
			})
			.filter(|entry| {
				params.action.is_none_or(|action| entry.image.actions.contains(&action)) && params.output.is_none_or(|output| entry.image.outputs.contains(&output))
			})
			.collect())
	}

	/// What the page offers for this model. An SVG model that takes a picture can turn one into an SVG.
	#[must_use]
	pub fn abilities(&self) -> ImageAbilities {
		let edits = self.model.capabilities.iter().any(|capability| capability == EDITING_CAPABILITY);
		let mut abilities = ImageAbilities {
			outputs: vec![ImageOutput::Image],
			actions: vec![ImageAction::Generate],
			aspect_ratios: Vec::new(),
			resolutions: Vec::new(),
			max_references: u32::from(edits),
			usual_costs: BTreeMap::new(),
		};
		let Some(support) = &self.support else {
			abilities.actions.extend(edits.then_some(ImageAction::Change));
			return abilities;
		};
		let svg = support.output_formats.iter().any(|format| format == "svg");
		let references = support.max_input_images.unwrap_or(0);
		let offered = [
			(ImageAction::Generate, support.min_input_images.unwrap_or(0) == 0),
			(ImageAction::Change, references > 0),
			(ImageAction::Area, support.mask.is_some()),
			(ImageAction::Vectorize, svg && references > 0),
			(ImageAction::Layers, support.layers),
			(ImageAction::Transparent, references > 0 && support.backgrounds.iter().any(|background| background == "transparent")),
			(ImageAction::Upscale, support.upscale_resolutions.iter().any(|size| size == UPSCALE_RESOLUTION)),
		];
		abilities.actions = offered.into_iter().filter_map(|(action, offered)| offered.then_some(action)).collect();
		abilities.outputs = [
			(ImageOutput::Image, support.output_formats.is_empty() || support.output_formats.iter().any(|format| format != "svg")),
			(ImageOutput::Svg, svg),
		]
		.into_iter()
		.filter_map(|(output, offered)| offered.then_some(output))
		.collect();
		// Leaving the ratio out already lets the model choose.
		abilities.aspect_ratios = support.aspect_ratios.iter().filter(|ratio| *ratio != "auto").cloned().collect();
		abilities.resolutions.clone_from(&support.resolutions);
		abilities.max_references = references;
		abilities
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
