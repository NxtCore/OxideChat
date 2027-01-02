use super::arena::{ArenaTurn, prepare_arena_turn};
use super::subagents::{AgentOffer, AgentSetup, offer_agents};
use super::request::{RequestInputs, build_request, turn_routing, turn_tool_ids};
use crate::config::Config;
use crate::types::catalog::GatewayCatalogModel;
use crate::types::models::Model;
use crate::types::providers::ProviderKind;
use crate::types::models_configs::ModelConfig;
use crate::i18n::I18n;
use crate::types::presets::preset_key_parts;
use crate::types::{
	ArenaRound, BudgetAdmission, ChatAttachment, EffectiveProviderRouting, BudgetError, BudgetReservation, BudgetSubject, Chat, CostDetails, HistoryBytes, JobState, Message, MessagePart, Preset, ReasoningDetails, RequestSettings, StreamData, StreamRequest,
	RunningTurn, SUBAGENT_REQUEST_TYPE, StreamingUserMessageCreate, SubagentStatus, TokenEstimate, Tool, UsageDetails, User,
};
use tokio_util::sync::CancellationToken;
use axum::response::{
	IntoResponse, Response,
	sse::{Event, KeepAlive, Sse},
};
use crate::types::rag::{KNOWLEDGE_BUILTIN, KnowledgeBase, ModelAccess, ModelTargets, RoutedModel, add_knowledge_tool, turn_knowledge_bases};
use crate::types::office::OfficeApp;
use crate::types::provider_routing::{narrow, not_allowed_key};
use crate::types::tools::McpConnection;
use omniference::types::{ChatRequestIR, ProviderRouting};
use sqlx::PgPool;
use std::{collections::HashMap, convert::Infallible, sync::Arc};
use uuid::Uuid;

const DEFAULT_OUTPUT_ESTIMATE: u64 = 4096;

/// A failure before the stream starts, delivered to the client as a single SSE error event.
#[derive(Debug)]
pub struct TurnError {
	code: &'static str,
	message: String,
}

impl TurnError {
	pub(super) fn new(code: &'static str, message: impl Into<String>) -> Self {
		Self { code, message: message.into() }
	}

	pub(crate) fn message(&self) -> &str {
		&self.message
	}
}

/// Who a turn answers: the user in a main chat, the user in a subagent chat, or a main agent that started the subagent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TurnRole {
	Main,
	SubagentChat,
	Background,
}

impl IntoResponse for TurnError {
	fn into_response(self) -> Response {
		let data = serde_json::to_string(&StreamData::Error {
			code: self.code.to_string(),
			message: self.message,
		})
		.unwrap_or_default();
		Sse::new(futures_util::stream::once(async move { Ok::<_, Infallible>(Event::default().data(data)) }))
			.keep_alive(KeepAlive::default())
			.into_response()
	}
}

/// Everything the stream needs once admission, persistence and request building succeeded.
pub struct PreparedTurn {
	pub(crate) chat_id: Uuid,
	pub(crate) model_id: Uuid,
	pub(crate) reservation: Option<BudgetReservation>,
	pub(crate) output_estimate: u64,
	pub(crate) user_id: Uuid,
	pub(crate) user_message: Option<Message>,
	pub(crate) ir: ChatRequestIR,
	pub(crate) assistant_parent_id: Option<Uuid>,
	pub(crate) assistant_fork_index: i32,
	pub(crate) reasoning_effort: Option<String>,
	pub(crate) reasoning_budget_tokens: Option<u32>,
	pub(crate) request_settings: RequestSettings,
	pub(crate) needs_title: bool,
	/// Whether the reply becomes the chat's active one; arena answers stay inactive until one is picked.
	pub(crate) active: bool,
	pub(crate) arena_round_id: Option<Uuid>,
	/// Knowledge bases the knowledge tool may search in this turn; checked again when it runs.
	pub(crate) knowledge_base_ids: Vec<Uuid>,
	/// The Office app whose tools the turn offers.
	pub(crate) office_app: Option<OfficeApp>,
	/// Stops the turn: the Stop button, a cancelled subagent or a stopped main turn.
	pub(crate) cancel: CancellationToken,
	/// The turn's registration in `JobState::running_turns`, removed when the turn ends.
	pub(crate) running: Option<RunningTurn>,
	/// Set when the turn offers the agent tools.
	pub(crate) agents: Option<AgentSetup>,
	pub(crate) role: TurnRole,
}

impl PreparedTurn {
	/// The user message a guard block of this turn marks, also when it was stored before the turn, as an edited one is.
	/// `None` for another answer to an answered message and for one arena answer, whose block says nothing about the others.
	pub(crate) fn blockable_message(&self) -> Option<Uuid> {
		let first_answer = self.assistant_fork_index == 1 && self.arena_round_id.is_none();
		self.user_message.as_ref().map(|message| message.id).or_else(|| self.assistant_parent_id.filter(|_| first_answer))
	}
}

/// A prepared turn: one reply, or an arena round where every model of the arena answers.
pub enum Turn {
	Single(Box<PreparedTurn>),
	Arena(Box<ArenaTurn>),
}

pub(super) fn internal(message: &'static str) -> impl FnOnce(sqlx::Error) -> TurnError {
	move |error| {
		tracing::error!(%error, "{message}");
		TurnError::new("internal_error", message)
	}
}

/// Text bytes of the new message: its content plus the text of its parts.
pub(crate) fn request_bytes(req: &StreamRequest) -> u64 {
	let parts = req.parts.iter().flatten().map(|part| match part {
		MessagePart::Text { text } | MessagePart::Reasoning { text } => text.len(),
		MessagePart::ToolCall { name, arguments, .. } => name.len() + arguments.len(),
		MessagePart::AgentResult { result, .. } => result.len(),
		MessagePart::Image { .. } | MessagePart::File { .. } | MessagePart::ToolResult { .. } => 0,
	});
	(req.content.len() + parts.sum::<usize>()) as u64
}

/// Adds up the text bytes of a turn's prompt, attached files included, and checks them against the model's context window.
pub(super) fn prompt_size(
	(model, system_config, interactive_ui): (&Model, Option<&ModelConfig>, bool),
	(history, attached, req): (HistoryBytes, u64, &StreamRequest),
	preset: Option<&Preset>,
	chat_prompt: Option<&str>,
) -> Result<u64, TurnError> {
	let system_bytes = system_config.and_then(|config| config.system_prompt.as_deref()).map_or(0, str::len);
	let interactive_bytes = if interactive_ui { crate::types::INTERACTIVE_UI_PROMPT.len() } else { 0 };
	let preset_bytes = preset.and_then(|preset| preset.system_prompt.as_deref()).map_or(0, str::len);
	let bytes = history
		.total
		.saturating_add(attached)
		.saturating_add(request_bytes(req))
		.saturating_add(system_bytes as u64)
		.saturating_add(chat_prompt.map_or(0, str::len) as u64)
		.saturating_add(interactive_bytes as u64)
		.saturating_add(preset_bytes as u64);
	fit_context(model, system_config, bytes, history.attached.saturating_add(attached))
}

/// Text bytes of the files the new message attaches, and those files; refuses files that do not exist or belong to someone else.
pub(crate) async fn attachment_bytes_with_cache(db: &PgPool, user_id: &Uuid, req: &StreamRequest) -> Result<(u64, HashMap<Uuid, ChatAttachment>), TurnError> {
	if req.skip_user_message {
		return Ok((0, HashMap::new()));
	}
	let ids: Vec<Uuid> = req
		.parts
		.iter()
		.flatten()
		.filter_map(|part| match part {
			MessagePart::File { attachment_id, .. } => Some(*attachment_id),
			_ => None,
		})
		.collect();
	let found = ChatAttachment::find_for_user(db, user_id, &ids).await.map_err(internal("Failed to load attachments"))?;
	if ids.iter().any(|id| !found.contains_key(id)) {
		return Err(TurnError::new("attachment_not_found", I18n::get().translate("chat.errors.attachment_not_found", &None)));
	}
	let bytes = ids.iter().filter_map(|id| found.get(id)).map(|attachment| attachment.prompt_text().len() as u64).sum();
	Ok((bytes, found))
}

/// The prompt bytes, of which `attached` are attached files' text; refuses a prompt with attached files, new or earlier in the chat, that does not fit the model's context window.
pub(crate) fn fit_context(model: &Model, system_config: Option<&ModelConfig>, bytes: u64, attached: u64) -> Result<u64, TurnError> {
	let limit = system_config
		.and_then(|config| config.context_length)
		.or(model.context_length)
		.and_then(|limit| u64::try_from(limit).ok())
		.filter(|limit| *limit > 0);
	let tokens = bytes.div_ceil(4);
	match limit {
		Some(limit) if attached > 0 && tokens > limit => {
			let args = HashMap::from([("tokens".to_owned(), tokens.to_string()), ("limit".to_owned(), limit.to_string())]);
			Err(TurnError::new("context_too_large", I18n::get().translate("chat.errors.context_too_large", &Some(args))))
		}
		_ => Ok(bytes),
	}
}

/// The model a key names: a provider model, or the model of a preset the user can see at the level the key asks for.
pub(super) async fn resolve_model(db: &PgPool, user_id: &Uuid, key: &str) -> Result<(Model, Option<Preset>), TurnError> {
	let not_found = || TurnError::new("not_found", "Model not found");
	let Some((slug, level)) = preset_key_parts(key) else {
		let model = Model::find_by_model_id(db, key).await.map_err(internal("Failed to fetch model"))?.ok_or_else(not_found)?;
		return Ok((model, None));
	};
	let preset = Preset::find_visible_by_slug(db, user_id, slug)
		.await
		.map_err(internal("Failed to fetch preset"))?
		.filter(|preset| preset.is_enabled)
		.ok_or_else(|| TurnError::new("not_found", I18n::get().translate("presets.errors.not_found", &None)))?
		.at_level(level)
		.ok_or_else(|| TurnError::new("not_found", I18n::get().translate("presets.errors.level_not_found", &None)))?;
	let model = match preset.base_model_id {
		Some(id) => Model::find_by_id(db, &id).await.map_err(internal("Failed to fetch model"))?,
		None => None,
	}
	.filter(|model| model.is_enabled)
	.ok_or_else(|| TurnError::new("not_found", I18n::get().translate("presets.errors.base_model_unavailable", &None)))?;
	Ok((model, Some(preset)))
}

pub(crate) fn output_estimate(model: &Model) -> u64 {
	model.max_tokens.and_then(|tokens| u64::try_from(tokens).ok()).filter(|tokens| *tokens > 0).unwrap_or(DEFAULT_OUTPUT_ESTIMATE)
}

pub(super) async fn admit(state: &JobState, user_id: Uuid, model: &Model, prompt_bytes: u64) -> Result<BudgetAdmission, TurnError> {
	let estimate = TokenEstimate::text(TokenEstimate::input_for_bytes(prompt_bytes), output_estimate(model));
	match state.budget_ledger.reserve_for_model(&state.db, BudgetSubject::user(user_id), &model.id, estimate).await {
		Ok(admission) => Ok(admission),
		Err(BudgetError::Exceeded) => Err(TurnError::new("budget_exceeded", "Budget exceeded for this model")),
		Err(error) => {
			tracing::error!(%error, "failed to check budget status");
			Err(TurnError::new("internal_error", "Failed to check budget status"))
		}
	}
}

pub(super) async fn store_user_message(db: &PgPool, chat_id: &Uuid, model_id: Option<&Uuid>, req: &StreamRequest, request_settings: &RequestSettings) -> Result<Option<Message>, TurnError> {
	let content_parts_json = req.parts.as_ref().and_then(|parts| serde_json::to_value(parts).ok());
	let last_active_message_id = Message::last_active_id(db, chat_id).await.ok().flatten();

	if req.skip_user_message {
		return Ok(None);
	}
	let message = Message::create_streaming_user(
		db,
		StreamingUserMessageCreate {
			chat_id,
			content: &req.content,
			content_parts: content_parts_json.as_ref(),
			model_id,
			reasoning_details: &ReasoningDetails {
				effort: req.reasoning_effort.clone(),
				budget_tokens: req.reasoning_budget_tokens.map(|b| b as i32),
			},
			usage_details: &UsageDetails::default(),
			cost_details: &CostDetails::default(),
			request_settings,
			parent_id: last_active_message_id,
		},
	)
	.await
	.map_err(|error| {
		tracing::error!(%error, "failed to save user message");
		TurnError::new("save_failed", "Failed to save message")
	})?;
	Ok(Some(message))
}

async fn regenerate_fork(db: &PgPool, chat_id: &Uuid, regen_id: &str, messages: Vec<Message>) -> Result<(Option<Uuid>, i32, Vec<Message>), TurnError> {
	let regen_uuid = Uuid::parse_str(regen_id).map_err(|_| TurnError::new("invalid_request", "Invalid regenerate_from_message_id"))?;

	let original = Message::find_by_id_and_chat(db, &regen_uuid, chat_id)
		.await
		.map_err(internal("Failed to fetch original message"))?
		.ok_or_else(|| TurnError::new("not_found", "Original message not found"))?;

	let parent_id = original.parent_id;
	let next_fork_index = Message::next_assistant_fork_index(db, chat_id, parent_id).await.unwrap_or(1);

	let filtered_messages: Vec<Message> = if let Some(pid) = parent_id {
		let parent_idx = messages.iter().position(|m| m.id == pid);
		match parent_idx {
			Some(idx) => messages.into_iter().take(idx + 1).collect(),
			None => messages,
		}
	} else {
		vec![]
	};

	Ok((parent_id, next_fork_index, filtered_messages))
}

/// The message the reply answers, the reply's fork index and the history it sees. A retry whose prompt was answered after
/// all, because the server finished after the client lost the connection, replaces that answer.
pub(crate) async fn select_fork(db: &PgPool, chat_id: &Uuid, req: &StreamRequest, user_message: Option<&Message>) -> Result<(Option<Uuid>, i32, Vec<Message>), TurnError> {
	let messages = Message::list_active_by_chat(db, chat_id).await.map_err(internal("Failed to fetch messages"))?;

	let answered = messages.last().filter(|message| req.skip_user_message && message.role == "assistant").map(|message| message.id.to_string());
	if let Some(regen_id) = req.regenerate_from_message_id.as_ref().or(answered.as_ref()) {
		regenerate_fork(db, chat_id, regen_id, messages).await
	} else {
		let parent = user_message.map(|m| m.id).or_else(|| messages.last().map(|m| m.id));
		Ok((parent, 1, messages))
	}
}

/// The upstream provider the user picked for a routing provider kind, if they get the selector, first in the
/// returned list. Cortecs cannot prefer one provider and fall back to any other, so in "prefer" mode the
/// model's other stored providers the user may use follow it.
///
/// A pick the user's teams do not allow refuses the turn; for other provider kinds, or without the
/// selector, the pick is ignored.
async fn picked_provider(
	db: &PgPool,
	model: &Model,
	kind: Option<&ProviderKind>,
	routing: Option<&EffectiveProviderRouting>,
	req: &StreamRequest,
) -> Result<Vec<String>, TurnError> {
	let Some(slug) = req.provider_slug.as_deref().map(str::trim).filter(|slug| !slug.is_empty()) else {
		return Ok(Vec::new());
	};
	let Some(kind) = kind.filter(|kind| kind.routes_upstream()) else {
		return Ok(Vec::new());
	};
	let Some(routing) = routing else {
		return Ok(Vec::new());
	};
	if !routing.selector_enabled {
		return Ok(Vec::new());
	}
	if !routing.allows(kind, slug) {
		return Err(TurnError::new("provider_not_allowed", I18n::get().translate("chat.errors.provider_not_allowed", &None)));
	}
	let mut slugs = vec![slug.to_string()];
	if *kind == ProviderKind::Cortecs && req.provider_routing_mode.as_deref() != Some("lock") {
		let stored = GatewayCatalogModel::provider_options_for_model(db, &model.id)
			.await
			.map_err(internal("Failed to fetch provider options"))?;
		slugs.extend(
			stored
				.options
				.into_iter()
				.filter_map(|option| option.provider_slug)
				.filter(|other| other != slug && routing.allows(kind, other)),
		);
	}
	Ok(slugs)
}

async fn load_knowledge_inputs(
	db: &PgPool,
	user_id: &Uuid,
	chat_id: &Uuid,
	model_id: &Uuid,
) -> Result<(Vec<ModelTargets>, Option<RoutedModel>, Option<EffectiveProviderRouting>), TurnError> {
	let (targets, model) = tokio::try_join!(ModelTargets::for_chat(db, chat_id), RoutedModel::find(db, model_id))
		.map_err(internal("Failed to check knowledge access"))?;
	let effective_routing = if model.as_ref().is_some_and(|m| m.kind.routes_upstream()) {
		Some(EffectiveProviderRouting::for_user(db, user_id).await.map_err(internal("Failed to check provider access"))?)
	} else {
		None
	};
	Ok((targets, model, effective_routing))
}

async fn provider_and_knowledge_access(
	db: &PgPool,
	(user_id, chat_id): (&Uuid, &Uuid),
	model: &Model,
	req: &StreamRequest,
) -> Result<(Vec<String>, KnowledgeCheck), TurnError> {
	let (targets, routed_model, effective_routing) = load_knowledge_inputs(db, user_id, chat_id, &model.id).await?;
	let provider_slugs = picked_provider(db, model, routed_model.as_ref().map(|m| &m.kind), effective_routing.as_ref(), req).await?;
	let check = knowledge_check(&targets, routed_model, turn_routing(req, &provider_slugs), effective_routing.as_ref())?;
	Ok((provider_slugs, check))
}

/// Decides from already loaded model targets, routed model and effective routing whether the turn's model is allowed
/// by the chat's excerpts, and returns the routing and access the middleware will send the turn with.
fn knowledge_check(
	targets: &[ModelTargets],
	model: Option<RoutedModel>,
	routing: Option<ProviderRouting>,
	effective_routing: Option<&EffectiveProviderRouting>,
) -> Result<KnowledgeCheck, TurnError> {
	let routing = match (&model, effective_routing) {
		(Some(routed), Some(effective)) if routed.kind.routes_upstream() => effective
			.restrict(&routed.kind, routing)
			.map_err(|error| TurnError::new("provider_not_allowed", I18n::get().translate(not_allowed_key(&error), &None)))?,
		_ => routing,
	};
	let access = match &model {
		Some(routed) => ModelTargets::decide_all(targets, routed),
		None if targets.iter().all(ModelTargets::is_unrestricted) => ModelAccess::Allowed,
		None => ModelAccess::Denied,
	};
	let check = KnowledgeCheck { model, routing, access };
	if check.reaches(&check.access) {
		Ok(check)
	} else {
		Err(TurnError::new("knowledge_model_not_allowed", I18n::get().translate("chat.errors.knowledge_model_not_allowed", &None)))
	}
}

pub(super) async fn require_model_access(db: &PgPool, user_id: &Uuid, model: &Model) -> Result<(), TurnError> {
	if Model::can_user_use_model(db, user_id, &model.id).await.map_err(internal("Failed to check model access"))? {
		Ok(())
	} else {
		Err(TurnError::new("model_not_allowed", "Model not available for this user"))
	}
}

async fn refuse_pending_round(db: &PgPool, chat_id: &Uuid) -> Result<(), TurnError> {
	match ArenaRound::pending_for_chat(db, chat_id).await.map_err(internal("Failed to fetch chat"))? {
		Some(_) => Err(TurnError::new("arena_pending", I18n::get().translate("chat.arena.pick_to_continue", &None))),
		None => Ok(()),
	}
}

/// Checks access and budget, stores the user message, picks the fork and builds the model request; an arena preset
/// prepares one request per model instead.
///
/// A chat whose last arena round still waits for a pick takes no new turn.
///
/// # Errors
/// Returns a [`TurnError`] whose code and message are sent to the client as an SSE error event.
pub async fn prepare_turn(state: &Arc<JobState>, user: &User, chat_id: Uuid, req: &StreamRequest) -> Result<Turn, TurnError> {
	let db = &state.db;

	let (chat_res, pending_res, model_res) = tokio::join!(
		Chat::find_by_id_and_user(db, &chat_id, &user.id),
		refuse_pending_round(db, &chat_id),
		resolve_model(db, &user.id, &req.model_key),
	);

	let chat = chat_res
		.map_err(internal("Failed to fetch chat"))?
		.ok_or_else(|| TurnError::new("chat_not_found", "Chat not found"))?;

	pending_res?;
	if chat.is_subagent() && req.regenerate_from_message_id.is_some() {
		return Err(TurnError::new("invalid_request", I18n::get().translate("subagents.errors.no_regenerate", &None)));
	}

	let (model, preset) = model_res?;
	chat.renew_temporary(db, Config::get().temporary_chats()).await.map_err(internal("Failed to update chat"))?;
	match preset {
		Some(ref arena) if arena.is_arena() && chat.is_subagent() => Err(TurnError::new("invalid_request", I18n::get().translate("subagents.errors.no_arena", &None))),
		Some(preset) if preset.is_arena() => {
			let mut turn = prepare_arena_turn(state, user, &chat, req, preset).await?;
			turn.running = state.running_turns.start(chat_id, &turn.cancel, false);
			Ok(Turn::Arena(Box::new(turn)))
		}
		preset => {
			let cancel = CancellationToken::new();
			let reserved = if chat.is_subagent() {
				Some(state.running_turns.start(chat_id, &cancel, true).ok_or_else(subagent_running)?)
			} else {
				None
			};
			let (mut turn, system_config) = prepare_single(state, user, &chat, req, (&model, preset)).await?;
			if chat.is_subagent() {
				turn.role = TurnRole::SubagentChat;
				Chat::set_subagent_status(db, &chat_id, SubagentStatus::Running).await.map_err(internal("Failed to update chat"))?;
			} else {
				attach_agents(state, user, &chat, (&model, system_config.as_ref()), &mut turn).await?;
			}
			turn.running = reserved.or_else(|| state.running_turns.start(chat_id, &cancel, false));
			turn.cancel = cancel;
			Ok(Turn::Single(Box::new(turn)))
		}
	}
}

/// Offers the agent tools to a turn of a main chat that may call them.
async fn attach_agents(state: &JobState, user: &User, chat: &Chat, (model, config): (&Model, Option<&ModelConfig>), turn: &mut PreparedTurn) -> Result<(), TurnError> {
	let tool_ids = turn_tool_ids(&turn.request_settings.enabled_tools, config);
	let capabilities = config.and_then(|config| config.capabilities.as_ref()).unwrap_or(&model.capabilities).0.as_slice();
	let offer = AgentOffer {
		state,
		user,
		chat,
		model,
		tool_ids: &tool_ids,
		capabilities,
		answers: turn.assistant_parent_id,
	};
	turn.agents = offer_agents(offer, &mut turn.ir).await?;
	if let Some(setup) = turn.agents.as_mut() {
		let ids: Vec<Uuid> = turn.request_settings.enabled_tools.iter().filter_map(|id| Uuid::parse_str(id).ok()).collect();
		let server_side = Tool::server_side_among(&state.db, &ids).await.map_err(internal("Failed to load tools"))?;
		setup.tools = server_side.iter().map(Uuid::to_string).collect();
	}
	Ok(())
}

fn subagent_running() -> TurnError {
	TurnError::new("subagent_running", I18n::get().translate("subagents.errors.running", &None))
}

/// Prepares a turn of subagent chat `child` that works on `task`, stopped by `cancel`: the preset's tools, else the main
/// turn's `inherited` tools, plus the admin's model tools, never the agent tools or client tools, billed like any chat turn
/// but as a `subagent` request.
///
/// # Errors
/// Returns a [`TurnError`] when the subagent already runs, or when access, budget or the request fail as for any turn.
pub(super) async fn prepare_subagent_turn(
	state: &Arc<JobState>,
	user: &User,
	(child, task): (&Chat, &str),
	(model, preset, inherited): (Model, Option<Preset>, &[String]),
	cancel: CancellationToken,
) -> Result<PreparedTurn, TurnError> {
	let running = state.running_turns.start(child.id, &cancel, true).ok_or_else(subagent_running)?;
	let req = StreamRequest {
		content: task.to_string(),
		parts: None,
		model_key: preset.as_ref().map_or_else(|| model.model_id.clone(), Preset::key),
		reasoning_effort: None,
		reasoning_budget_tokens: None,
		tools_enabled: Some(preset.as_ref().map_or_else(|| inherited.to_vec(), |preset| preset.tool_ids.iter().map(Uuid::to_string).collect())),
		sampling: None,
		skip_user_message: false,
		regenerate_from_message_id: None,
		provider_slug: None,
		provider_routing_mode: None,
		knowledge_base_ids: None,
		excluded_mcp_connection_ids: None,
		office_app: None,
		office_tools_off: Vec::new(),
	};
	let (mut turn, _) = prepare_single(state, user, child, &req, (&model, preset)).await?;
	turn.role = TurnRole::Background;
	turn.ir.metadata.insert("oxide_request_type".to_string(), SUBAGENT_REQUEST_TYPE.to_string());
	turn.needs_title = child.title.is_none();
	turn.cancel = cancel;
	turn.running = Some(running);
	Chat::set_subagent_status(&state.db, &child.id, SubagentStatus::Running).await.map_err(internal("Failed to update chat"))?;
	Ok(turn)
}

async fn prepare_single(
	state: &Arc<JobState>,
	user: &User,
	chat: &Chat,
	req: &StreamRequest,
	(model, preset): (&Model, Option<Preset>),
) -> Result<(PreparedTurn, Option<ModelConfig>), TurnError> {
	let db = &state.db;
	let chat_id = chat.id;

	let in_scope = !chat.is_subagent() && crate::config::Config::get().interactive_ui_applies(&model.provider_id, &model.id);
	let (model_access_res, provider_knowledge_res, system_config_res, history_bytes_res, attached_res, interactive_res) = tokio::join!(
		require_model_access(db, &user.id, model),
		provider_and_knowledge_access(db, (&user.id, &chat_id), model, req),
		ModelConfig::find_system_by_stable_key(db, &model.model_id),
		Message::active_prompt_bytes(db, &chat_id),
		attachment_bytes_with_cache(db, &user.id, req),
		crate::types::served_interactive_provider(db, &chat_id, in_scope.then_some(model.provider_id)),
	);
	model_access_res?;
	let (provider_slugs, knowledge_check) = provider_knowledge_res?;
	let system_config = system_config_res.ok().flatten();
	let history = history_bytes_res.map_err(internal("Failed to check budget status"))?;
	let (attached, loaded_attachments) = attached_res?;
	let interactive_provider = interactive_res.map_err(internal("Failed to read the chat's route pin"))?;
	let interactive_ui = interactive_provider.is_some();
	let chat_prompt = chat.sampling.system_prompt.as_deref().map(str::trim).filter(|prompt| !prompt.is_empty());
	let bytes = prompt_size(
		(model, system_config.as_ref(), interactive_ui),
		(history, attached, req),
		preset.as_ref(),
		chat_prompt,
	)?;
	let budget = admit(state, user.id, model, bytes).await?;

	let request_settings = RequestSettings {
		office_app: req.office_app,
		interactive_ui_provider_id: interactive_provider,
		model_key: Some(req.model_key.clone()),
		provider_slug: req.provider_slug.as_ref().map(|slug| slug.trim().to_string()).filter(|slug| !slug.is_empty()),
		provider_routing_mode: Some(req.provider_routing_mode.clone().unwrap_or_else(|| "prefer".to_string())),
		enabled_tools: requested_tools(req, preset.as_ref()),
	};

	McpConnection::exclude_for_chat(db, &user.id, &chat_id, req.excluded_mcp_connection_ids.as_deref())
		.await
		.map_err(internal("Failed to save the chat's MCP accounts"))?;
	let user_message = store_user_message(db, &chat_id, Some(&model.id), req, &request_settings).await?;

	let ((assistant_parent_id, assistant_fork_index, messages), tool_enabled) = tokio::try_join!(
		select_fork(db, &chat_id, req, user_message.as_ref()),
		knowledge_tool_enabled(db, &request_settings.enabled_tools, system_config.as_ref()),
	)?;

	let inputs = RequestInputs {
		user,
		chat_id: &chat_id,
		req,
		chat_sampling: &chat.sampling,
		chat_prompt,
		model,
		preset: preset.as_ref(),
		system_config: system_config.as_ref(),
		enabled_tools: &request_settings.enabled_tools,
		provider_slugs: &provider_slugs,
		config_tools: true,
		prefetched_attachments: Some(&loaded_attachments),
		interactive_ui,
	};
	let (mut ir, mut knowledge) = tokio::try_join!(
		build_request(db, &inputs, messages),
		async {
			let mut bases = knowledge_bases(state, &user.id, &chat_id, req, preset.as_ref()).await?;
			allowed_for_model(db, &knowledge_check, &mut bases).await?;
			Ok::<_, TurnError>(bases)
		}
	)?;
	let capabilities = system_config.as_ref().and_then(|config| config.capabilities.as_ref()).unwrap_or(&model.capabilities).0.as_slice();
	offer_knowledge(&mut ir, &mut knowledge, tool_enabled, capabilities);
	let office_app = offer_office_tools(&mut ir, req.office_app, &req.office_tools_off, capabilities);

	let turn = PreparedTurn {
		chat_id,
		model_id: model.id,
		reservation: budget.reservation,
		output_estimate: output_estimate(model),
		user_id: user.id,
		user_message,
		ir,
		assistant_parent_id,
		assistant_fork_index,
		reasoning_effort: req.reasoning_effort.clone(),
		reasoning_budget_tokens: req.reasoning_budget_tokens,
		request_settings,
		needs_title: chat.needs_title(),
		active: true,
		arena_round_id: None,
		knowledge_base_ids: knowledge.iter().map(|base| base.id).collect(),
		office_app,
		cancel: CancellationToken::new(),
		running: None,
		agents: None,
		role: TurnRole::Main,
	};
	Ok((turn, system_config))
}

/// The tools the turn asked for: a locking preset's, else the request's.
fn requested_tools(req: &StreamRequest, preset: Option<&Preset>) -> Vec<String> {
	match preset {
		Some(preset) if preset.tools_locked => preset.tool_ids.iter().map(Uuid::to_string).collect(),
		_ => req.tools_enabled.clone().unwrap_or_default(),
	}
}

/// Whether a model with `capabilities` calls tools; one without any listed is taken to.
fn calls_tools(capabilities: &[String]) -> bool {
	capabilities.is_empty() || capabilities.iter().any(|capability| capability == "TOOLS")
}

/// Offers the knowledge tool for `knowledge` while its tool row is on and the model calls tools; otherwise no base is searched.
fn offer_knowledge(ir: &mut ChatRequestIR, knowledge: &mut Vec<KnowledgeBase>, tool_enabled: bool, capabilities: &[String]) {
	if !tool_enabled {
		knowledge.clear();
		return;
	}
	if !calls_tools(capabilities) {
		knowledge.clear();
	}
	add_knowledge_tool(ir, knowledge);
}

/// Offers the tools of the Office app that sent the turn, without those turned off, when the model calls tools; returns the app whose tools it offered.
pub(crate) fn offer_office_tools(ir: &mut ChatRequestIR, app: Option<OfficeApp>, turned_off: &[String], capabilities: &[String]) -> Option<OfficeApp> {
	let app = app.filter(|_| calls_tools(capabilities))?;
	app.offer_tools(ir, turned_off);
	Some(app)
}

/// Whether the knowledge tool row is among the tools this turn may call.
async fn knowledge_tool_enabled(db: &PgPool, enabled_tools: &[String], system_config: Option<&ModelConfig>) -> Result<bool, TurnError> {
	let ids: Vec<Uuid> = turn_tool_ids(enabled_tools, system_config).iter().filter_map(|id| Uuid::parse_str(id).ok()).collect();
	if ids.is_empty() {
		return Ok(false);
	}
	let tool = Tool::enabled_builtin_among(db, &ids, KNOWLEDGE_BUILTIN).await.map_err(internal("Failed to load tools"))?;
	Ok(tool.is_some())
}

async fn knowledge_bases(state: &JobState, user_id: &Uuid, chat_id: &Uuid, req: &StreamRequest, preset: Option<&Preset>) -> Result<Vec<KnowledgeBase>, TurnError> {
	let db = &state.db;
	let mut ids = match &req.knowledge_base_ids {
		Some(ids) => KnowledgeBase::attach_to_chat(db, user_id, chat_id, ids).await,
		None => KnowledgeBase::chat_ids(db, chat_id).await,
	}
	.map_err(internal("Failed to load knowledge bases"))?;
	if let Some(preset) = preset {
		ids.extend(KnowledgeBase::preset_ids(db, &preset.id).await.map_err(internal("Failed to load knowledge bases"))?);
	}
	turn_knowledge_bases(state, user_id, &ids).await.map_err(internal("Failed to load knowledge bases"))
}

/// What the knowledge in a chat allows the turn's model, and the routing the middleware will send the turn with.
pub(crate) struct KnowledgeCheck {
	model: Option<RoutedModel>,
	routing: Option<ProviderRouting>,
	access: ModelAccess,
}

impl KnowledgeCheck {
	fn reaches(&self, access: &ModelAccess) -> bool {
		match access {
			ModelAccess::Allowed => true,
			ModelAccess::Upstream(allowed) => narrow(self.routing.clone(), allowed).is_some(),
			ModelAccess::Denied => false,
		}
	}
}

/// Refuses the turn before anything is stored when the chat holds excerpts its model may not see through `routing`, after
/// the user's routing policy narrowed it the way the routing middleware will; the middleware checks every request again.
pub(crate) async fn require_knowledge_access(db: &PgPool, user_id: &Uuid, chat_id: &Uuid, model_id: &Uuid, routing: Option<ProviderRouting>) -> Result<KnowledgeCheck, TurnError> {
	let (targets, model, effective_routing) = load_knowledge_inputs(db, user_id, chat_id, model_id).await?;
	knowledge_check(&targets, model, routing, effective_routing.as_ref())
}

/// Keeps the knowledge bases that, together with the excerpts the chat holds and the bases kept before them, still reach
/// the turn's model through its routing, so a search is never followed by a refusal.
pub(crate) async fn allowed_for_model(db: &PgPool, check: &KnowledgeCheck, bases: &mut Vec<KnowledgeBase>) -> Result<(), TurnError> {
	let base_ids: Vec<Uuid> = bases.iter().map(|base| base.id).collect();
	let targets = ModelTargets::load(db, &base_ids).await.map_err(internal("Failed to load knowledge bases"))?;
	let mut access = check.access.clone();
	bases.retain(|base| {
		let Some(targets) = targets.get(&base.id) else {
			return true;
		};
		let Some(model) = &check.model else {
			return false;
		};
		let combined = access.clone().and(targets.decide(model));
		let keep = check.reaches(&combined);
		if keep {
			access = combined;
		}
		keep
	});
	Ok(())
}
