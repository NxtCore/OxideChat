use super::{AdminGatewayModelTarget, EnabledGatewayTarget, ModelAliasResponse};
use crate::types::{model_type, public_model_id};
use chrono::{DateTime, Utc};
use sqlx::types::Json;
use uuid::Uuid;

pub(super) struct GatewayModelRow {
	pub id: Uuid,
	pub name: String,
	pub enabled: bool,
	pub retries: i32,
	pub first_chunk_timeout_ms: Option<i32>,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
	pub managed_by_config_file: bool,
}

pub(super) struct TargetRow {
	pub gateway_model_id: Uuid,
	pub model_id: Uuid,
	pub engine_model_id: String,
	pub display_name: String,
	pub provider_name: String,
	pub capabilities: Json<Vec<String>>,
	pub output_modalities: Json<Vec<String>>,
	pub enabled: bool,
	pub priority: i32,
	pub weight: i32,
}

impl From<TargetRow> for AdminGatewayModelTarget {
	fn from(row: TargetRow) -> Self {
		Self {
			model_id: row.model_id,
			display_name: row.display_name,
			public_model_id: public_model_id(&row.provider_name, &row.engine_model_id),
			provider_name: row.provider_name,
			model_type: model_type(&row.capabilities.0, &row.output_modalities.0).to_owned(),
			enabled: row.enabled,
			priority: row.priority,
			weight: row.weight,
			cooling_down: super::cooling_down(&row.gateway_model_id, &row.model_id),
		}
	}
}

#[derive(sqlx::FromRow)]
pub(super) struct ModelTypeRow {
	pub id: Uuid,
	pub capabilities: Json<Vec<String>>,
	pub output_modalities: Json<Vec<String>>,
}

pub(super) struct AliasRow {
	pub gateway_model_id: Uuid,
	pub alias: String,
}

pub(super) struct ModelAliasRow {
	pub alias: String,
	pub model_id: Uuid,
	pub engine_model_id: String,
	pub display_name: String,
	pub provider_name: String,
	pub enabled: bool,
	pub managed_by_config_file: bool,
}

impl From<ModelAliasRow> for ModelAliasResponse {
	fn from(row: ModelAliasRow) -> Self {
		Self {
			public_model_id: public_model_id(&row.provider_name, &row.engine_model_id),
			alias: row.alias,
			model_id: row.model_id,
			display_name: row.display_name,
			enabled: row.enabled,
			managed_by_config_file: row.managed_by_config_file,
		}
	}
}

pub(super) struct NameRow {
	pub id: Option<Uuid>,
	pub name: Option<String>,
	pub retries: Option<i32>,
	pub first_chunk_timeout_ms: Option<i32>,
	pub model_id: Option<Uuid>,
	pub priority: Option<i32>,
	pub weight: Option<i32>,
	#[allow(dead_code)]
	pub position: Option<i32>,
	pub alias_model_id: Option<Uuid>,
}

pub(super) struct EnabledGatewayTargetRow {
	pub gateway_id: Uuid,
	pub name: String,
	pub aliases: Vec<String>,
	pub provider_name: String,
	pub engine_model_id: String,
}

impl From<EnabledGatewayTargetRow> for EnabledGatewayTarget {
	fn from(row: EnabledGatewayTargetRow) -> Self {
		Self {
			gateway_id: row.gateway_id,
			name: row.name,
			aliases: row.aliases,
			provider_name: row.provider_name,
			engine_model_id: row.engine_model_id,
		}
	}
}

pub(super) struct ListedGatewayModelRow {
	pub name: String,
	pub updated_at: DateTime<Utc>,
	pub aliases: Vec<String>,
	pub capabilities: Json<Vec<String>>,
	pub output_modalities: Json<Vec<String>>,
}

pub(super) struct ListedModelAliasRow {
	pub alias: String,
	pub created_at: DateTime<Utc>,
	pub capabilities: Json<Vec<String>>,
	pub output_modalities: Json<Vec<String>>,
}
