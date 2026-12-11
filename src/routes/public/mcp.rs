//! User-owned MCP server management routes.
//!
//! Any authenticated user may register, discover, and remove their own remote
//! (Streamable HTTP) MCP servers.

use crate::types::tools::*;
use crate::types::{AppError, AuthUser, JobState, json_ok};
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use crate::utils::tools::mcp::McpToolInfo;
use axum::{
	Json,
	extract::{Path, Query, State},
	http::StatusCode,
	response::{IntoResponse, Redirect, Response},
};
use std::sync::Arc;
use uuid::Uuid;

/// GET /api/v1/mcp-servers
pub async fn list_servers(State(state): State<Arc<JobState>>, user: AuthUser) -> Result<Response, AppError> {
	json_ok(McpScope::User(user.id).list(&state.db).await?)
}

/// POST /api/v1/mcp-servers
pub async fn create_server(State(state): State<Arc<JobState>>, user: AuthUser, Json(req): Json<CreateMcpServerRequest>) -> Result<Response, AppError> {
	let response = McpScope::User(user.id).create(&state.db, &req).await?;
	Ok(ResponseBuilder::new(ResponseBody::Json(response)).status(StatusCode::CREATED).build())
}

/// GET /api/v1/mcp-servers/:id
pub async fn get_server(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	let server = McpServer::find_scoped(&state.db, &id, Some(&user.id)).await?.ok_or(ErrorCode::NotFound)?;
	json_ok(server.into_response_with_tools(&state.db, Some(&user.id)).await)
}

/// PUT /api/v1/mcp-servers/:id
pub async fn update_server(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>, Json(req): Json<UpdateMcpServerRequest>) -> Result<Response, AppError> {
	let response = McpScope::User(user.id).update(&state.db, &id, &req).await?;
	state.mcp_pool.evict(&id).await;
	json_ok(response)
}

/// DELETE /api/v1/mcp-servers/:id
pub async fn delete_server(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	if !McpServer::delete_scoped(&state.db, &id, Some(&user.id)).await? {
		return Err(ErrorCode::NotFound.into());
	}
	state.mcp_pool.evict(&id).await;
	Ok((StatusCode::NO_CONTENT, "").into_response())
}

/// POST /api/v1/mcp-servers/:id/sync-tools
///
/// Accepts tool schemas discovered client-side (browser calling the local MCP)
/// and persists them as `Tool` records, exactly like server-side discover would.
/// Used for user-owned MCP servers whose URL is only reachable from the user's
/// machine (e.g. localhost).
pub async fn sync_tools_from_client(
	State(state): State<Arc<JobState>>,
	user: AuthUser,
	Path(id): Path<Uuid>,
	Json(req): Json<SyncMcpToolsRequest>,
) -> Result<Response, AppError> {
	let server = McpServer::find_scoped(&state.db, &id, Some(&user.id)).await?.ok_or(ErrorCode::NotFound)?;
	if !server.runs_in_browser() {
		return Err(ErrorCode::ValidationFailed.into());
	}

	let discovered: Vec<McpToolInfo> = req
		.tools
		.into_iter()
		.map(|t| McpToolInfo {
			name: t.name,
			description: t.description,
			input_schema: t.input_schema,
		})
		.collect();

	server.sync_tools(&state.db, Some(&user.id), &discovered).await?;

	let _ = McpServer::set_health(&state.db, &server.id, "healthy").await;
	state.mcp_pool.evict(&server.id).await;

	json_ok(McpDiscoveryResponse::new(server.name, discovered))
}

/// POST /api/v1/mcp-servers/:id/discover
///
/// Connect to the server, list its tools, and (re)generate the user's `Tool`
/// records for it so they become available in the chat tool selector.
pub async fn discover_server(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	let server = McpServer::find_scoped(&state.db, &id, Some(&user.id)).await?.ok_or(ErrorCode::NotFound)?;
	if server.runs_in_browser() {
		return Err(ErrorCode::ValidationFailed.into());
	}
	server.run_discovery(&state.db, &state.mcp_pool, Some(&user.id), &user.id).await
}

/// POST /api/v1/mcp-servers/:id/connections
///
/// Starts a sign-in to an OAuth server, the user's own or an admin's, and answers with the address to send
/// the user to. Signing in again under an existing label replaces that connection.
pub async fn start_connection(
	State(state): State<Arc<JobState>>,
	user: AuthUser,
	Path(id): Path<Uuid>,
	Json(req): Json<StartMcpConnectionRequest>,
) -> Result<Response, AppError> {
	let server = McpServer::find_owned_or_system(&state.db, &id, &user.id).await?.ok_or(ErrorCode::NotFound)?;
	let authorization_url = server.start_sign_in(&state.db, &user.id, &req.label, req.return_to.as_deref()).await?;
	json_ok(StartMcpConnectionResponse { authorization_url })
}

/// GET /api/v1/mcp/oauth/callback
///
/// Finishes a sign-in and sends the user back to where they started it, with `mcp_connected` or
/// `mcp_error` (a `mcp.error.<reason>` key) in the query.
pub async fn oauth_callback(State(state): State<Arc<JobState>>, user: AuthUser, Query(params): Query<McpOAuthCallbackParams>) -> Response {
	let pending = match PendingSignIn::take(&state.db, &user.id, params.state.as_deref().unwrap_or_default()).await {
		Ok(pending) => pending,
		Err(error) => return back_to("/", "mcp_error", error.reason()),
	};
	let return_to = pending.return_to.clone();
	let Some(code) = params.code.as_deref().filter(|_| params.error.is_none()) else {
		return back_to(&return_to, "mcp_error", "sign_in_cancelled");
	};
	let server_id = pending.server_id;
	match pending.complete(&state.db, code).await {
		Ok(connection) => {
			state.mcp_pool.evict(&connection.id).await;
			if let Ok(Some(server)) = McpServer::find_scoped(&state.db, &server_id, Some(&user.id)).await {
				let _ = server.run_discovery(&state.db, &state.mcp_pool, Some(&user.id), &user.id).await;
			}
			back_to(&return_to, "mcp_connected", &server_id.to_string())
		}
		Err(error) => {
			tracing::warn!(server_id = %server_id, %error, "MCP sign-in failed");
			back_to(&return_to, "mcp_error", error.reason())
		}
	}
}

fn back_to(path: &str, key: &str, value: &str) -> Response {
	let separator = if path.contains('?') { '&' } else { '?' };
	Redirect::to(&format!("{path}{separator}{key}={value}")).into_response()
}

/// GET /api/v1/mcp-connections
pub async fn list_connections(State(state): State<Arc<JobState>>, user: AuthUser) -> Result<Response, AppError> {
	json_ok(McpConnectionsResponse {
		servers: McpConnection::servers_for_user(&state.db, &user.id).await?,
		connections: McpConnection::list_for_user(&state.db, &user.id).await?,
	})
}

pub async fn rename_connection(
	State(state): State<Arc<JobState>>,
	user: AuthUser,
	Path(id): Path<Uuid>,
	Json(req): Json<RenameMcpConnectionRequest>,
) -> Result<Response, AppError> {
	McpConnection::rename(&state.db, &id, &user.id, &req.label).await?;
	Ok(StatusCode::NO_CONTENT.into_response())
}

/// DELETE /api/v1/mcp-connections/:id
pub async fn delete_connection(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	if !McpConnection::delete(&state.db, &id, &user.id).await? {
		return Err(ErrorCode::NotFound.into());
	}
	state.mcp_pool.evict(&id).await;
	Ok((StatusCode::NO_CONTENT, "").into_response())
}
