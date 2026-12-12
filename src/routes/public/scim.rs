use crate::types::*;
use crate::utils::rate_limit::{self, RATE_LIMIT_WINDOW};
use axum::{
	Extension,
	body::Bytes,
	extract::{
		Path, Query, Request, State,
		rejection::{BytesRejection, QueryRejection},
	},
	http::{HeaderValue, StatusCode, header},
	middleware::Next,
	response::{IntoResponse, Response},
};
use serde_json::Value;
use std::sync::Arc;
use uuid::Uuid;

/// Authenticates `Authorization: Bearer oxs_…` and rate limits each token.
pub async fn authenticate(State(state): State<Arc<JobState>>, mut request: Request, next: Next) -> Response {
	let token = request
		.headers()
		.get(header::AUTHORIZATION)
		.and_then(|value| value.to_str().ok())
		.and_then(|value| value.trim().split_once(' '))
		.filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
		.map(|(_, token)| token.trim().to_owned());
	let context = match token {
		Some(token) => ScimToken::authenticate(&state.db, &token).await,
		None => Ok(None),
	};
	let context = match context {
		Ok(Some(context)) => context,
		Ok(None) => return ScimError::unauthorized().into_response(),
		Err(error) => return ScimError::from(error).into_response(),
	};
	if !rate_limit::global().allow(&format!("scim:{}", context.token_id), REQUESTS_PER_MINUTE, RATE_LIMIT_WINDOW).await {
		return ScimError::rate_limited().into_response();
	}
	request.extensions_mut().insert(context);
	next.run(request).await
}

fn base_url() -> String {
	std::env::var("BASE_URL").unwrap_or_default().trim_end_matches('/').to_owned()
}

fn resource_id(id: &str) -> Result<Uuid, ScimError> {
	Uuid::parse_str(id).map_err(|_| ScimError::not_found())
}

fn json_body(body: Result<Bytes, BytesRejection>) -> Result<Value, ScimError> {
	let body = body.map_err(|rejection| if rejection.status() == StatusCode::PAYLOAD_TOO_LARGE { ScimError::too_large() } else { ScimError::invalid_syntax("invalid_json") })?;
	serde_json::from_slice(&body).map_err(|_| ScimError::invalid_syntax("invalid_json"))
}

fn user_response(status: StatusCode, user: &ScimUserRow) -> Response {
	scim_json(status, &user.to_resource(&base_url()))
}

/// `GET /Users`: one page of the users this token may see, optionally filtered by `userName` or `externalId`.
pub async fn list_users(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<ScimContext>,
	query: Result<Query<ScimListQuery>, QueryRejection>,
) -> Result<Response, ScimError> {
	let Query(query) = query.map_err(|_| ScimError::invalid_value("invalid_query"))?;
	let filter = query.filter.as_deref().map(UserFilter::parse).transpose()?;
	let start_index = query.start_index.unwrap_or(1).max(1);
	let count = query.count.unwrap_or(100).clamp(0, MAX_PAGE_SIZE);
	let page = context.list(&state.db, filter.as_ref(), start_index, count).await?;
	let base = base_url();
	let resources = page.users.iter().map(|user| user.to_resource(&base)).collect();
	Ok(scim_json(StatusCode::OK, &list_response(page.total, start_index, resources)))
}

/// `GET /Users/{id}`.
pub async fn get_user(State(state): State<Arc<JobState>>, Extension(context): Extension<ScimContext>, Path(id): Path<String>) -> Result<Response, ScimError> {
	let user = context.find(&state.db, &resource_id(&id)?).await?.ok_or(ScimError::not_found())?;
	Ok(user_response(StatusCode::OK, &user))
}

/// `POST /Users`: creates a user or links an existing SSO user, answered with a `Location` header.
pub async fn create_user(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<ScimContext>,
	body: Result<Bytes, BytesRejection>,
) -> Result<Response, ScimError> {
	let change = UserChange::from_resource(&json_body(body)?)?;
	let (user, _) = context.create(&state.db, &change).await?;
	let base = base_url();
	let mut response = scim_json(StatusCode::CREATED, &user.to_resource(&base));
	if let Ok(location) = HeaderValue::from_str(&user.location(&base)) {
		response.headers_mut().insert(header::LOCATION, location);
	}
	Ok(response)
}

/// `PUT /Users/{id}`: replaces the attributes `OxideChat` keeps.
pub async fn replace_user(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<ScimContext>,
	Path(id): Path<String>,
	body: Result<Bytes, BytesRejection>,
) -> Result<Response, ScimError> {
	let change = UserChange::from_resource(&json_body(body)?)?;
	let user = context.update(&state.db, &resource_id(&id)?, &change, "scim_user_updated").await?;
	Ok(user_response(StatusCode::OK, &user))
}

/// `PATCH /Users/{id}`: applies a SCIM `PatchOp`, all operations or none.
pub async fn patch_user(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<ScimContext>,
	Path(id): Path<String>,
	body: Result<Bytes, BytesRejection>,
) -> Result<Response, ScimError> {
	let change = UserChange::from_patch(&json_body(body)?)?;
	let user = context.update(&state.db, &resource_id(&id)?, &change, "scim_user_updated").await?;
	Ok(user_response(StatusCode::OK, &user))
}

/// Disables the user: SCIM never deletes an account, so its chats and usage stay.
pub async fn delete_user(State(state): State<Arc<JobState>>, Extension(context): Extension<ScimContext>, Path(id): Path<String>) -> Result<Response, ScimError> {
	let change = UserChange { active: Some(false), ..UserChange::default() };
	context.update(&state.db, &resource_id(&id)?, &change, "scim_user_deactivated").await?;
	Ok(StatusCode::NO_CONTENT.into_response())
}

async fn group_response(state: &JobState, context: &ScimContext, status: StatusCode, group: &ScimGroupRow, with_members: bool) -> Result<Response, ScimError> {
	let members = if with_members { Some(context.group_members(&state.db, &[group.id]).await?) } else { None };
	Ok(scim_json(status, &group.to_resource(&base_url(), members.as_deref())))
}

/// `GET /Groups`: one page of the groups this token may see, optionally filtered by `displayName` or `externalId`.
pub async fn list_groups(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<ScimContext>,
	Query(query): Query<ScimListQuery>,
) -> Result<Response, ScimError> {
	let filter = query.filter.as_deref().map(GroupFilter::parse).transpose()?;
	let start_index = query.start_index.unwrap_or(1).max(1);
	let count = query.count.unwrap_or(100).clamp(0, MAX_PAGE_SIZE);
	let page = context.list_groups(&state.db, filter.as_ref(), start_index, count).await?;
	let members = if query.excludes_members() {
		None
	} else {
		let ids: Vec<Uuid> = page.groups.iter().map(|group| group.id).collect();
		Some(context.group_members(&state.db, &ids).await?)
	};
	let base = base_url();
	let resources = page.groups.iter().map(|group| group.to_resource(&base, members.as_deref())).collect();
	Ok(scim_json(StatusCode::OK, &list_response(page.total, start_index, resources)))
}

/// `GET /Groups/{id}`.
pub async fn get_group(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<ScimContext>,
	Path(id): Path<String>,
	Query(query): Query<ScimListQuery>,
) -> Result<Response, ScimError> {
	let group = context.find_group(&state.db, &resource_id(&id)?).await?.ok_or(ScimError::not_found())?;
	group_response(&state, &context, StatusCode::OK, &group, !query.excludes_members()).await
}

/// `POST /Groups`: creates a team SCIM manages, answered with a `Location` header.
pub async fn create_group(State(state): State<Arc<JobState>>, Extension(context): Extension<ScimContext>, body: Result<Bytes, BytesRejection>) -> Result<Response, ScimError> {
	let change = GroupChange::from_resource(&json_body(body)?)?;
	let group = context.create_group(&state.db, &change).await?;
	let mut response = group_response(&state, &context, StatusCode::CREATED, &group, true).await?;
	if let Ok(location) = HeaderValue::from_str(&group.location(&base_url())) {
		response.headers_mut().insert(header::LOCATION, location);
	}
	Ok(response)
}

/// `PUT /Groups/{id}`: replaces the name, `externalId` and, when sent, the members.
pub async fn replace_group(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<ScimContext>,
	Path(id): Path<String>,
	body: Result<Bytes, BytesRejection>,
) -> Result<Response, ScimError> {
	let change = GroupChange::from_resource(&json_body(body)?)?;
	let group = context.update_group(&state.db, &resource_id(&id)?, &change, "scim_group_updated").await?;
	group_response(&state, &context, StatusCode::OK, &group, true).await
}

/// Answers 204 like Entra ID expects; the group can be read again with `GET`.
pub async fn patch_group(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<ScimContext>,
	Path(id): Path<String>,
	body: Result<Bytes, BytesRejection>,
) -> Result<Response, ScimError> {
	let change = GroupChange::from_patch(&json_body(body)?)?;
	context.update_group(&state.db, &resource_id(&id)?, &change, "scim_group_updated").await?;
	Ok(StatusCode::NO_CONTENT.into_response())
}

/// Unlinks the team: it stays as a normal team with its members, budgets, model access and keys.
pub async fn delete_group(State(state): State<Arc<JobState>>, Extension(context): Extension<ScimContext>, Path(id): Path<String>) -> Result<Response, ScimError> {
	context.delete_group(&state.db, &resource_id(&id)?).await?;
	Ok(StatusCode::NO_CONTENT.into_response())
}

/// `GET /ServiceProviderConfig`.
pub async fn service_provider_config() -> Response {
	scim_json(StatusCode::OK, &crate::types::service_provider_config())
}

/// `GET /ResourceTypes`.
pub async fn list_resource_types() -> Response {
	scim_json(StatusCode::OK, &resource_types(None).unwrap_or_default())
}

/// `GET /ResourceTypes/{id}`.
pub async fn get_resource_type(Path(id): Path<String>) -> Result<Response, ScimError> {
	resource_types(Some(&id)).map(|body| scim_json(StatusCode::OK, &body)).ok_or(ScimError::not_found())
}

/// `GET /Schemas`.
pub async fn list_schemas() -> Response {
	scim_json(StatusCode::OK, &schemas(None).unwrap_or_default())
}

/// `GET /Schemas/{id}`.
pub async fn get_schema(Path(id): Path<String>) -> Result<Response, ScimError> {
	schemas(Some(&id)).map(|body| scim_json(StatusCode::OK, &body)).ok_or(ScimError::not_found())
}

/// Any other SCIM path.
pub async fn not_found() -> Response {
	ScimError::not_found().into_response()
}
