use crate::types::consts::{ADMIN_TOOLS_EDIT, ADMIN_TOOLS_VIEW};
use crate::types::tools::*;
use crate::types::{AppError, AuthUser, JobState, json_ok};
use crate::utils::encryption::hex_encode;
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use axum::{
	Json,
	extract::{Path, State},
	http::StatusCode,
	response::{IntoResponse, Response},
};
use base64::Engine;
use sha2::{Digest, Sha256};
use std::sync::Arc;
use uuid::Uuid;

pub async fn list_tools(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_TOOLS_VIEW).await?;
	json_ok(Tool::list_responses(&state.db, None).await?)
}

pub async fn get_tool(State(state): State<Arc<JobState>>, auth: AuthUser, Path(tool_id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_TOOLS_VIEW).await?;

	let tool = Tool::find_by_id_system(&state.db, &tool_id).await?.ok_or(ErrorCode::NotFound)?;
	let functions = ToolFunction::list_by_tool(&state.db, &tool_id).await.unwrap_or_default();
	json_ok(ToolResponse::from_tool_with_functions(tool, functions))
}

fn validate_http_entrypoints<'a>(base_url: Option<&str>, entrypoints: impl IntoIterator<Item = Option<&'a str>>) -> Result<(), AppError> {
	let Some(base_url) = base_url else {
		return Ok(());
	};
	for entrypoint in entrypoints {
		crate::utils::tools::http::function_url(base_url, entrypoint).map_err(|_| ErrorCode::ValidationFailed)?;
	}
	Ok(())
}

pub async fn create_tool(State(state): State<Arc<JobState>>, auth: AuthUser, Json(req): Json<CreateToolRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_TOOLS_EDIT).await?;

	if req.source_kind == ToolSourceKind::Http {
		let base_url = req.source_config.get("url").and_then(serde_json::Value::as_str);
		validate_http_entrypoints(base_url, req.functions.iter().map(|f| f.entrypoint.as_deref()))?;
	}

	let (tool, functions) = Tool::create_system(&state.db, &req).await?;
	Ok(ResponseBuilder::new(ResponseBody::Json(ToolResponse::from_tool_with_functions(tool, functions)))
		.status(StatusCode::CREATED)
		.build())
}

pub async fn update_tool(State(state): State<Arc<JobState>>, auth: AuthUser, Path(tool_id): Path<Uuid>, Json(req): Json<UpdateToolRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_TOOLS_EDIT).await?;

	if Tool::update_redirects_secrets(&state.db, &tool_id, &req).await? {
		return Err(ErrorCode::SecretRequiredForNewHost.into());
	}
	if let Some(functions) = &req.functions
		&& let Some(existing) = Tool::find_by_id_system(&state.db, &tool_id).await?
		&& existing.source_kind == ToolSourceKind::Http
	{
		let effective_url = req
			.source_config
			.as_ref()
			.and_then(|config| config.get("url"))
			.and_then(serde_json::Value::as_str)
			.or_else(|| existing.source_config.get("url").and_then(serde_json::Value::as_str));
		validate_http_entrypoints(effective_url, functions.iter().map(|f| f.entrypoint.as_deref()))?;
	}
	let (tool, functions) = Tool::update_system(&state.db, &tool_id, &req).await?.ok_or(ErrorCode::NotFound)?;
	json_ok(ToolResponse::from_tool_with_functions(tool, functions))
}

pub async fn delete_tool(State(state): State<Arc<JobState>>, auth: AuthUser, Path(tool_id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_TOOLS_EDIT).await?;

	if !Tool::delete_system(&state.db, &tool_id).await? {
		return Err(ErrorCode::NotFound.into());
	}
	Ok((StatusCode::NO_CONTENT, "").into_response())
}

pub async fn get_tool_settings(State(state): State<Arc<JobState>>, auth: AuthUser, Path(tool_id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_TOOLS_VIEW).await?;
	json_ok(Tool::system_settings_for_admin(&state.db, &tool_id).await?)
}

/// PUT /api/v1/admin/tools/:id/settings
pub async fn set_tool_settings(
	State(state): State<Arc<JobState>>,
	auth: AuthUser,
	Path(tool_id): Path<Uuid>,
	Json(req): Json<SetToolSettingsRequest>,
) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_TOOLS_EDIT).await?;

	Tool::set_system_settings(&state.db, &tool_id, &req.settings).await?;
	Ok((StatusCode::NO_CONTENT, "").into_response())
}

pub async fn upload_wasm(State(state): State<Arc<JobState>>, auth: AuthUser, Json(req): Json<UploadWasmRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_TOOLS_EDIT).await?;

	let blob = base64::engine::general_purpose::STANDARD
		.decode(&req.content)
		.map_err(|_| ErrorCode::ValidationFailed)?;

	if blob.len() > 4 * 1024 * 1024 || blob.first_chunk::<4>() != Some(&[0x00, 0x61, 0x73, 0x6D]) {
		return Err(ErrorCode::ValidationFailed.into());
	}

	if req.filename.split('.').next_back() != Some("wasm") {
		return Err(ErrorCode::ValidationFailed.into());
	}

	let mut hasher = Sha256::new();
	hasher.update(&blob);
	let hash = hex_encode(&hasher.finalize());

	let existing = WasmBlob::find_by_hash(&state.db, &hash, None).await?;
	let created = existing.is_none();
	let blob_id = match existing {
		Some(id) => id,
		None => WasmBlob::create(&state.db, None, Some(&req.filename), Some("wasm"), &blob, blob.len() as i32, &hash).await?,
	};

	let response = UploadWasmResponse {
		blob_id,
		size_bytes: blob.len() as i32,
		sha256_hash: hash,
		compiled_from: Some("wasm".to_string()),
	};
	let status = if created { StatusCode::CREATED } else { StatusCode::OK };
	Ok(ResponseBuilder::new(ResponseBody::Json(response)).status(status).build())
}

pub async fn test_tool(State(state): State<Arc<JobState>>, auth: AuthUser, Path(tool_id): Path<Uuid>, Json(req): Json<TestToolRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_TOOLS_EDIT).await?;

	let tool = Tool::find_by_id_system(&state.db, &tool_id).await?.ok_or(ErrorCode::NotFound)?;
	json_ok(tool.run_test(&state, &req, &auth.id).await?)
}
