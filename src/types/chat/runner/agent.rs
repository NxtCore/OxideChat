use super::prepare::{PreparedTurn, TurnRole};
use super::subagents::{AgentEvent, AgentResult, Subagents, TurnOutcome, agent_result_message, is_agent_tool};
use super::title::{TitleJob, first_user_text, generate_title};
use super::tools::{execute_tool_by_name, get_client_tool_info};
use crate::config::Config;
use crate::types::guard::GuardMiddleware;
use crate::types::office::{OfficeApp, document_text};
use crate::types::rag::{KNOWLEDGE_TOOL, KnowledgeBase, RagError, run_knowledge_tool};
use crate::ai;
use crate::types::{
	BUDGET_RESERVATION_METADATA_KEY, BudgetError, BudgetReservation, BudgetSubject, ChatMessageResponse, CostDetails, JobState, Message, MessagePart, PendingCall,
	ReasoningDetails, RequestSettings, StreamData, StreamingAssistantMessageCreate, TokenEstimate, ToolExecution, ToolExecutionInternal, UsageDetails,
};
use axum::response::sse::Event;
use futures_util::{Stream, StreamExt};
use omniference::{
	stream::{FinishReason, StreamEvent},
	types::{ChatRequestIR, ContentPart, Message as OmniMessage, Role, ToolSpec},
};
use std::{
	collections::{HashMap, HashSet},
	convert::Infallible,
	sync::Arc,
	time::{Duration, Instant},
};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

const MAX_ITERATIONS: usize = 10;

pub(crate) struct ToolCall {
	pub(crate) id: String,
	pub(crate) name: String,
	pub(crate) args: serde_json::Value,
}

pub(crate) struct ToolOutput {
	pub(crate) output: serde_json::Value,
	pub(crate) error: Option<String>,
	pub(crate) tool_id: Option<Uuid>,
	pub(crate) function_id: Option<Uuid>,
}

#[allow(clippy::large_enum_variant)]
pub(crate) enum Finish {
	Continue,
	Stop(StreamData),
}

#[derive(Default)]
struct IterationState {
	pending_tool_calls: HashMap<String, (String, String)>,
	tool_results: Vec<ToolExecutionInternal>,
	content: String,
	reasoning: String,
	completed_tool_calls: Vec<(String, String, serde_json::Value)>,
	first_token: Option<Instant>,
	tool_time: Duration,
	finish_reason: Option<FinishReason>,
	saw_tool_call: bool,
}

/// Tokens used by every request of a turn, shown on the message.
#[derive(Default)]
pub(crate) struct TokenTotals {
	pub(crate) input: u32,
	pub(crate) output: u32,
	pub(crate) reasoning: u32,
	pub(crate) cached_input: u32,
	pub(crate) cache_write: u32,
}

pub(crate) struct AgentRun {
	state: Arc<JobState>,
	reservation: Option<BudgetReservation>,
	output_estimate: u64,
	pub(crate) tokens: TokenTotals,
	user_id: Uuid,
	chat_id: Uuid,
	model_id: Uuid,
	assistant_parent_id: Option<Uuid>,
	assistant_fork_index: i32,
	reasoning_effort: Option<String>,
	reasoning_budget_tokens: Option<u32>,
	request_settings: RequestSettings,
	needs_title: bool,
	active: bool,
	arena_round_id: Option<Uuid>,
	knowledge_base_ids: Vec<Uuid>,
	office_app: Option<OfficeApp>,
	start_time: Instant,
	base_ir: ChatRequestIR,
	allowed_tool_names: HashSet<String>,
	current_messages: Vec<OmniMessage>,
	iteration: usize,
	full_content: String,
	reasoning_content: String,
	reasoning_start: Option<Instant>,
	reasoning_latency_ms: Option<i32>,
	time_to_first_token: Option<Duration>,
	generation_time: Duration,
	finish_reason: Option<FinishReason>,
	cost_details: CostDetails,
	all_tool_executions: Vec<ToolExecutionInternal>,
	assistant_message_parts: Vec<MessagePart>,
	step: IterationState,
	cancel: tokio_util::sync::CancellationToken,
	_running: Option<crate::types::RunningTurn>,
	role: TurnRole,
	/// Steps the turn may take; every subagent started adds one for its result.
	max_iterations: usize,
	stopped: bool,
}

pub(crate) fn sse(data: StreamData) -> Result<Event, Infallible> {
	Ok(Event::default().data(serde_json::to_string(&data).unwrap_or_default()))
}

fn error_event(code: &str, message: impl Into<String>) -> StreamData {
	StreamData::Error {
		code: code.to_string(),
		message: message.into(),
	}
}

/// Why the next request of a turn cannot be sent.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct StepError {
	pub(crate) code: &'static str,
	message: &'static str,
}

impl StepError {
	const MAX_ITERATIONS: Self = Self {
		code: "max_iterations",
		message: "Maximum tool call iterations reached",
	};
	const BUDGET_EXCEEDED: Self = Self {
		code: "budget_exceeded",
		message: "Budget exceeded for this model",
	};
	const BUDGET_UNAVAILABLE: Self = Self {
		code: "internal_error",
		message: "Failed to check budget status",
	};

	fn event(&self) -> StreamData {
		error_event(self.code, self.message)
	}
}

fn add_cost(total: &mut Option<f64>, cost: Option<f64>) {
	if let Some(cost) = cost {
		*total = Some(total.unwrap_or(0.0) + cost);
	}
}

pub(crate) fn prompt_bytes(messages: &[OmniMessage]) -> u64 {
	let part_bytes = |part: &ContentPart| match part {
		ContentPart::Text(text) => text.len(),
		ContentPart::ToolCall { arguments, .. } => arguments.len(),
		_ => 0,
	};
	messages.iter().flat_map(|message| &message.parts).map(part_bytes).sum::<usize>() as u64
}

pub(crate) fn offered_tool_names(tools: &[ToolSpec]) -> HashSet<String> {
	tools
		.iter()
		.map(|spec| match spec {
			ToolSpec::JsonSchema { name, .. } => name.clone(),
		})
		.collect()
}

impl AgentRun {
	pub(crate) fn new(state: Arc<JobState>, mut turn: PreparedTurn, start_time: Instant) -> Self {
		let mut base_ir = turn.ir;
		let allowed_tool_names = offered_tool_names(&base_ir.tools);
		let current_messages = std::mem::take(&mut base_ir.messages);
		Self {
			state,
			reservation: turn.reservation,
			output_estimate: turn.output_estimate,
			tokens: TokenTotals::default(),
			user_id: turn.user_id,
			chat_id: turn.chat_id,
			model_id: turn.model_id,
			assistant_parent_id: turn.assistant_parent_id,
			assistant_fork_index: turn.assistant_fork_index,
			reasoning_effort: turn.reasoning_effort,
			reasoning_budget_tokens: turn.reasoning_budget_tokens,
			request_settings: turn.request_settings,
			needs_title: turn.needs_title,
			active: turn.active,
			arena_round_id: turn.arena_round_id,
			knowledge_base_ids: turn.knowledge_base_ids,
			office_app: turn.office_app,
			start_time,
			base_ir,
			allowed_tool_names,
			current_messages,
			iteration: 0,
			full_content: String::new(),
			reasoning_content: String::new(),
			reasoning_start: None,
			reasoning_latency_ms: None,
			time_to_first_token: None,
			generation_time: Duration::ZERO,
			finish_reason: None,
			cost_details: CostDetails::default(),
			all_tool_executions: Vec::new(),
			assistant_message_parts: Vec::new(),
			step: IterationState::default(),
			cancel: turn.cancel,
			_running: turn.running.take(),
			role: turn.role,
			max_iterations: MAX_ITERATIONS,
			stopped: false,
		}
	}

	/// Builds the next request of the turn. Every request after the first reserves its own budget,
	/// which Omniference's cost record settles once the request ends.
	pub(crate) async fn next_request(&mut self) -> Result<ChatRequestIR, StepError> {
		self.iteration += 1;
		if self.iteration > self.max_iterations {
			tracing::warn!(max_iterations = self.max_iterations, "max agentic iterations reached");
			return Err(StepError::MAX_ITERATIONS);
		}
		self.step = IterationState::default();
		if self.iteration > 1 {
			self.reservation = None;
			self.reservation = self.reserve_step().await?;
		}
		let mut ir = self.base_ir.clone();
		ir.messages = self.current_messages.clone();
		if let Some(reservation) = &self.reservation {
			ir.metadata.insert(BUDGET_RESERVATION_METADATA_KEY.to_string(), reservation.id.to_string());
		}
		Ok(ir)
	}

	async fn reserve_step(&self) -> Result<Option<BudgetReservation>, StepError> {
		let estimate = TokenEstimate::text(TokenEstimate::input_for_bytes(prompt_bytes(&self.current_messages)), self.output_estimate);
		match self.state.budget_ledger.reserve_for_model(&self.state.db, BudgetSubject::user(self.user_id), &self.model_id, estimate).await {
			Ok(admission) => Ok(admission.reservation),
			Err(BudgetError::Exceeded) => Err(StepError::BUDGET_EXCEEDED),
			Err(error) => {
				tracing::error!(%error, "failed to check budget status");
				Err(StepError::BUDGET_UNAVAILABLE)
			}
		}
	}

	/// Saves what earlier requests of the turn produced when a later one cannot run, so a turn
	/// stopped by its budget or the iteration limit keeps its answer so far.
	pub(crate) async fn save_partial(&mut self) -> Option<StreamData> {
		let produced = !self.full_content.is_empty() || !self.assistant_message_parts.is_empty() || !self.all_tool_executions.is_empty() || !self.step.content.is_empty();
		if produced { Some(self.finalize_turn().await) } else { None }
	}

	/// The title request for a chat that had no title before this turn, once the turn produced an answer.
	pub(crate) fn title_job(&self) -> Option<TitleJob> {
		if !self.needs_title || self.full_content.is_empty() {
			return None;
		}
		Some(TitleJob {
			state: Arc::clone(&self.state),
			user_id: self.user_id,
			chat_id: self.chat_id,
			chat_model_id: self.model_id,
			question: first_user_text(&self.current_messages),
			answer: self.full_content.clone(),
			subagent: self.role != TurnRole::Main,
		})
	}

	async fn block_user_message(&self, error: &omniference::adapters::InferenceError, user_message_id: Option<Uuid>) {
		let (omniference::adapters::InferenceError::Forbidden { code, .. }, Some(id)) = (error, user_message_id) else {
			return;
		};
		if code == "guard_blocked"
			&& let Err(error) = Message::mark_guard_blocked(&self.state.db, &id).await
		{
			tracing::error!(%error, message_id = %id, "failed to mark a blocked message");
		}
	}

	fn chat_failed(&self, error: &omniference::adapters::InferenceError) -> StreamData {
		if let omniference::adapters::InferenceError::Forbidden { code, message } = error {
			return error_event(code, message.clone());
		}
		tracing::error!(%error, iteration = self.iteration, "failed to start chat iteration");
		error_event("chat_error", crate::i18n::I18n::get().translate("chat.errors.request_failed", &None))
	}

	pub(crate) fn apply(&mut self, event: StreamEvent) -> Option<StreamData> {
		match event {
			StreamEvent::TextDelta { content } => {
				if !content.is_empty() {
					self.mark_first_token();
				}
				if let Some(start) = self.reasoning_start.take() {
					self.reasoning_latency_ms = Some(start.elapsed().as_millis() as i32);
				}
				self.full_content.push_str(&content);
				self.step.content.push_str(&content);
				Some(StreamData::TextDelta { content })
			}
			StreamEvent::ReasoningDelta { content } => {
				if !content.is_empty() {
					self.mark_first_token();
				}
				if self.reasoning_start.is_none() {
					self.reasoning_start = Some(Instant::now());
				}
				self.reasoning_content.push_str(&content);
				self.step.reasoning.push_str(&content);
				Some(StreamData::ReasoningDelta { content })
			}
			StreamEvent::ToolCallStart { id, name, args_json } => {
				self.mark_first_token();
				self.step.saw_tool_call = true;
				let name = self.offered_tool_name(name);
				self.step.pending_tool_calls.insert(id.clone(), (name.clone(), args_json.to_string()));
				Some(StreamData::ToolCallStart { id, name })
			}
			StreamEvent::ToolCallDelta { id, args_delta_json } => {
				let delta_str = match &args_delta_json {
					serde_json::Value::String(s) => s.clone(),
					other => other.to_string(),
				};
				if let Some((_, args)) = self.step.pending_tool_calls.get_mut(&id) {
					args.push_str(&delta_str);
				}
				Some(StreamData::ToolCallDelta { id, args_delta: delta_str })
			}
			StreamEvent::Tokens { input, output } => {
				self.tokens.input += input;
				self.tokens.output += output;
				Some(self.tokens_event())
			}
			StreamEvent::OpenAIMetadata {
				prompt_tokens_details,
				completion_tokens_details,
				..
			} => {
				if let Some(details) = prompt_tokens_details {
					self.tokens.cached_input += details.cached_tokens;
					self.tokens.cache_write += details.cache_write_tokens;
				}
				let reasoning = completion_tokens_details.map_or(0, |details| details.reasoning_tokens);
				self.tokens.reasoning += reasoning;
				(reasoning > 0).then(|| self.tokens_event())
			}
			StreamEvent::ReasoningBlock { .. } => {
				self.mark_first_token();
				None
			}
			StreamEvent::Finish { reason } => {
				self.step.finish_reason = Some(reason);
				None
			}
			StreamEvent::Error { code, message } => Some(StreamData::Error { code, message }),
			StreamEvent::Cost { cost } => {
				add_cost(&mut self.cost_details.input, cost.prompt);
				add_cost(&mut self.cost_details.output, cost.completion);
				add_cost(&mut self.cost_details.reasoning, cost.reasoning);
				add_cost(&mut self.cost_details.total, Some(cost.total));
				Some(StreamData::Usage { cost_details: self.cost_details })
			}
			_ => None,
		}
	}

	fn tokens_event(&self) -> StreamData {
		StreamData::Tokens {
			input: self.tokens.input,
			output: self.tokens.output,
			reasoning: (self.tokens.reasoning > 0).then_some(self.tokens.reasoning),
		}
	}

	fn mark_first_token(&mut self) {
		if self.step.first_token.is_none() {
			self.step.first_token = Some(Instant::now());
		}
		if self.time_to_first_token.is_none() {
			self.time_to_first_token = Some(self.start_time.elapsed());
		}
	}

	pub(crate) fn close_step(&mut self) {
		if let Some(first_token) = self.step.first_token.take() {
			self.generation_time += first_token.elapsed().saturating_sub(self.step.tool_time);
		}
		let fallback = if self.step.saw_tool_call { FinishReason::ToolCalls } else { FinishReason::Stop };
		self.finish_reason = Some(self.step.finish_reason.unwrap_or(fallback));
	}

	pub(crate) fn take_pending_call(&mut self, id: String, args: serde_json::Value) -> Option<ToolCall> {
		let (name, _) = self.step.pending_tool_calls.remove(&id)?;
		self.step.completed_tool_calls.push((id.clone(), name.clone(), args.clone()));
		Some(ToolCall { id, name, args })
	}

	/// Whether `name` was offered to the model in `base_ir.tools` for this turn.
	#[must_use]
	pub(crate) fn is_offered_tool(&self, name: &str) -> bool {
		self.allowed_tool_names.contains(name)
	}

	/// The name of the offered tool a model means. Small models put the arguments behind it, as in `word_search{}`.
	fn offered_tool_name(&self, name: String) -> String {
		match name.split_once('{') {
			Some((base, _)) if !self.is_offered_tool(&name) && self.is_offered_tool(base.trim()) => base.trim().to_string(),
			_ => name,
		}
	}

	pub(crate) fn refused_unoffered_tool(name: &str) -> ToolOutput {
		let args = std::collections::HashMap::from([("name".to_string(), name.to_string())]);
		let message = crate::i18n::I18n::get().translate("chat.errors.tool_not_offered", &Some(args));
		ToolOutput {
			output: serde_json::json!({"error": message}),
			error: Some(message),
			tool_id: None,
			function_id: None,
		}
	}

	/// Whether `call` is the knowledge tool this turn offered; it wins over a user tool of the same name.
	fn is_knowledge_call(&self, call: &ToolCall) -> bool {
		call.name == KNOWLEDGE_TOOL && !self.knowledge_base_ids.is_empty()
	}

	pub(crate) async fn client_tool(&self, call: &ToolCall) -> Option<(StreamData, Option<Uuid>, PendingCall)> {
		if !self.is_offered_tool(&call.name) || self.is_knowledge_call(call) || self.role == TurnRole::Background {
			return None;
		}
		let office_app = self.office_app.filter(|app| app.has_tool(&call.name));
		let (mcp_server_id, mcp_tool_name, tool_id) = match office_app {
			Some(_) => (None, None, None),
			None => {
				let (server_id, tool_name, tool_id) = get_client_tool_info(&self.state.db, &call.name, self.user_id).await?;
				(Some(server_id), Some(tool_name), Some(tool_id))
			}
		};
		let event = StreamData::ClientToolCall {
			id: call.id.clone(),
			name: call.name.clone(),
			args: call.args.clone(),
			mcp_server_id,
			mcp_tool_name,
			office_app,
		};
		let pending = self.state.client_tool_pending.register(call.id.clone(), self.user_id).await;
		Some((event, tool_id, pending))
	}

	async fn await_client_result(&self, call_id: &str, tool_id: Option<Uuid>, mut pending: PendingCall) -> ToolOutput {
		let output = tokio::select! {
			result = pending.wait(std::time::Duration::from_secs(120)) => result.unwrap_or_else(|| {
				tracing::warn!(call_id, "client tool call timed out or failed");
				serde_json::json!({"error": "Client tool execution timed out"})
			}),
			() = self.cancel.cancelled() => serde_json::json!({"error": "Stopped by the user"}),
		};
		ToolOutput {
			output,
			error: None,
			tool_id,
			function_id: None,
		}
	}

	/// What the Office pane read from the document, or the refusal of a guard rule in its place, so that no step or later
	/// turn sends refused text to a model. Other results, and every result while the setting is off, stay as they are.
	pub(crate) async fn checked_document(&self, call: &ToolCall, result: ToolOutput) -> ToolOutput {
		if !self.office_app.is_some_and(|app| app.has_tool(&call.name)) || !Config::get().guard().check_documents {
			return result;
		}
		let text = document_text(&result.output);
		let guard = GuardMiddleware::new(Arc::clone(&self.state));
		let refusal = tokio::select! {
			checked = guard.check_document(&text, &self.base_ir.metadata) => match checked {
				Ok(()) => return result,
				Err(refusal) => refusal,
			},
			() = self.cancel.cancelled() => "Stopped by the user".to_string(),
		};
		ToolOutput {
			output: serde_json::json!({"error": refusal}),
			error: Some(refusal),
			tool_id: None,
			function_id: None,
		}
	}

	/// Refuses a browser tool in a subagent turn, which no browser waits on.
	async fn refuse_browser_tool(&self, call: &ToolCall) -> Option<ToolOutput> {
		if self.role != TurnRole::Background || get_client_tool_info(&self.state.db, &call.name, self.user_id).await.is_none() {
			return None;
		}
		let message = "Browser tools are not available to subagents".to_string();
		Some(ToolOutput {
			output: serde_json::json!({"error": message}),
			error: Some(message),
			tool_id: None,
			function_id: None,
		})
	}

	async fn run_server_tool(&self, call: &ToolCall) -> ToolOutput {
		if !self.is_offered_tool(&call.name) {
			return Self::refused_unoffered_tool(&call.name);
		}
		if self.is_knowledge_call(call) {
			let result = match run_knowledge_tool(&self.state, &self.user_id, Some(&self.chat_id), &self.knowledge_base_ids, &call.args).await {
				Ok(output) => {
					let mut sources: Vec<Uuid> = output.sources.iter().map(|source| source.knowledge_base_id).collect();
					sources.sort_unstable();
					sources.dedup();
					KnowledgeBase::record_chat_sources(&self.state.db, &self.chat_id, &sources).await.map(|()| output).map_err(RagError::from)
				}
				Err(error) => Err(error),
			};
			return match result {
				Ok(output) => ToolOutput {
					output: serde_json::to_value(output).unwrap_or_default(),
					error: None,
					tool_id: None,
					function_id: None,
				},
				Err(error) => {
					tracing::warn!(%error, "knowledge search failed");
					let reason = crate::i18n::I18n::get().translate(&format!("rag.error.{}", error.reason()), &None);
					let args = std::collections::HashMap::from([("reason".to_string(), reason)]);
					let message = crate::i18n::I18n::get().translate("chat.errors.knowledge_search_failed", &Some(args));
					ToolOutput {
						output: serde_json::json!({"error": message}),
						error: Some(message),
						tool_id: None,
						function_id: None,
					}
				}
			};
		}
		match execute_tool_by_name(&self.state, self.user_id, &self.chat_id, &call.name, call.args.clone()).await {
			Ok(result) => ToolOutput {
				output: result.output,
				error: None,
				tool_id: Some(result.tool_id),
				function_id: result.function_id,
			},
			Err(e) => ToolOutput {
				output: serde_json::json!({"error": e}),
				error: Some(e),
				tool_id: None,
				function_id: None,
			},
		}
	}

	pub(crate) fn record_tool_result(&mut self, call: ToolCall, started: Instant, result: ToolOutput) -> StreamData {
		let ToolOutput { output, error, tool_id, function_id } = result;
		self.step.tool_time += started.elapsed();
		self.step.tool_results.push(ToolExecutionInternal {
			call_id: call.id.clone(),
			tool_name: call.name.clone(),
			args: call.args,
			output: output.clone(),
			error: error.clone(),
			execution_ms: started.elapsed().as_millis() as i32,
			tool_id,
			function_id,
		});
		StreamData::ToolResult {
			id: call.id,
			output,
			error,
			tool_id,
			tool_function: function_id,
			tool_name: Some(call.name),
		}
	}

	/// Whether the step that just ended leaves the model nothing to read but the results of subagents still running.
	pub(crate) fn waits_for_agents(&self, results: &[AgentResult], running: usize) -> bool {
		self.step.tool_results.is_empty() && results.is_empty() && running > 0
	}

	/// Ends the turn, or continues it with the step's tool results and the subagent results that arrived.
	pub(crate) async fn finish_iteration(&mut self, results: Vec<AgentResult>) -> Finish {
		if self.step.tool_results.is_empty() && results.is_empty() {
			Finish::Stop(self.finalize_turn().await)
		} else {
			self.continue_with_tools();
			self.add_agent_results(results);
			Finish::Continue
		}
	}

	/// Hands notes to the model ahead of the user's new message, which stays last so guard rules check it.
	pub(crate) fn add_notes(&mut self, notes: Vec<AgentResult>) {
		let end = self.current_messages.len();
		let prompt = self.current_messages.iter().rposition(|message| message.role == Role::User).unwrap_or(end);
		self.add_agent_results(notes);
		self.current_messages[prompt..].rotate_left(end - prompt);
	}

	pub(crate) fn add_agent_results(&mut self, results: Vec<AgentResult>) {
		for AgentResult { agent_id, agent, status, result } in results {
			self.current_messages.push(agent_result_message(&agent_id, &agent, status.as_str(), &result));
			self.assistant_message_parts.push(MessagePart::AgentResult {
				agent_id,
				agent,
				status: status.as_str().to_string(),
				result,
			});
		}
	}

	/// Every subagent started gets one more step for its result.
	pub(crate) fn allow_step(&mut self) {
		self.max_iterations += 1;
	}

	/// Stops the turn: what it produced so far is saved with the finish reason `stopped`.
	pub(crate) async fn stop(&mut self) -> Option<StreamData> {
		self.stopped = true;
		self.close_step();
		self.save_partial().await
	}

	fn continue_with_tools(&mut self) {
		let mut assistant_parts: Vec<ContentPart> = Vec::new();
		if !self.step.reasoning.is_empty() {
			self.assistant_message_parts.push(MessagePart::Reasoning { text: self.step.reasoning.clone() });
		}
		if !self.step.content.is_empty() {
			assistant_parts.push(ContentPart::Text(self.step.content.clone()));
			self.assistant_message_parts.push(MessagePart::Text { text: self.step.content.clone() });
		}
		for (call_id, tool_name, args) in self.step.completed_tool_calls.drain(..) {
			let arguments = match &args {
				serde_json::Value::String(s) => s.clone(),
				other => other.to_string(),
			};
			self.assistant_message_parts.push(MessagePart::ToolCall {
				id: call_id.clone(),
				name: tool_name.clone(),
				arguments: arguments.clone(),
			});
			assistant_parts.push(ContentPart::ToolCall {
				id: call_id,
				name: tool_name,
				arguments,
			});
		}
		if !assistant_parts.is_empty() {
			self.current_messages.push(OmniMessage {
				role: Role::Assistant,
				parts: assistant_parts,
				name: None,
				is_error: None,
			});
		}

		for exec in self.step.tool_results.drain(..) {
			if matches!(exec.tool_name.as_str(), "imagegen" | "imagegen_generate" | "imagegen_edit")
				&& exec.error.is_none()
				&& let Some(image_id) = exec.output.get("image_id").and_then(serde_json::Value::as_str)
				&& Uuid::parse_str(image_id).is_ok()
			{
				self.assistant_message_parts.push(MessagePart::Image { image_id: image_id.to_string() });
			}
			let result_text = if let Some(ref err) = exec.error {
				format!("Error: {}", err)
			} else {
				serde_json::to_string(&exec.output).unwrap_or_else(|_| exec.output.to_string())
			};

			self.current_messages.push(OmniMessage {
				role: Role::Tool,
				parts: vec![ContentPart::Text(result_text)],
				name: Some(exec.call_id.clone()),
				is_error: None,
			});
			self.assistant_message_parts.push(MessagePart::ToolResult { tool_call_id: exec.call_id.clone() });

			self.all_tool_executions.push(exec);
		}
	}

	async fn save_message(&mut self) -> Result<Message, sqlx::Error> {
		let usage_details = UsageDetails {
			input_tokens: Some(self.tokens.input as i32),
			output_tokens: Some(self.tokens.output as i32),
			reasoning_tokens: Some(self.tokens.reasoning as i32),
			latency_ms: Some(self.start_time.elapsed().as_millis() as i32),
			reasoning_latency_ms: self.reasoning_latency_ms,
			cached_input_tokens: Some(self.tokens.cached_input as i32),
			cache_write_tokens: Some(self.tokens.cache_write as i32),
			time_to_first_token_ms: self.time_to_first_token.map(|ttft| ttft.as_millis() as i32),
			generation_ms: (!self.generation_time.is_zero()).then_some(self.generation_time.as_millis() as i32),
			finish_reason: if self.stopped { Some("stopped".to_string()) } else { self.finish_reason.map(|reason| reason.as_str().to_string()) },
			steps: Some(self.iteration as i32),
		};
		let reasoning_details = ReasoningDetails {
			effort: self.reasoning_effort.clone(),
			budget_tokens: self.reasoning_budget_tokens.map(|b| b as i32),
		};

		if !self.step.reasoning.is_empty() {
			self.assistant_message_parts.push(MessagePart::Reasoning { text: self.step.reasoning.clone() });
		}
		if !self.step.content.is_empty() {
			self.assistant_message_parts.push(MessagePart::Text { text: self.step.content.clone() });
		}
		let has_tool_calls = self.assistant_message_parts.iter().any(|p| matches!(p, MessagePart::ToolCall { .. } | MessagePart::AgentResult { .. }));
		let content_parts_json = if has_tool_calls {
			serde_json::to_value(&self.assistant_message_parts).ok()
		} else {
			None
		};

		Message::create_streaming_assistant(
			&self.state.db,
			StreamingAssistantMessageCreate {
				chat_id: &self.chat_id,
				content: &self.full_content,
				content_parts: content_parts_json.as_ref(),
				reasoning_content: if self.reasoning_content.is_empty() { None } else { Some(&self.reasoning_content) },
				model_id: &self.model_id,
				reasoning_details: &reasoning_details,
				usage_details: &usage_details,
				cost_details: &self.cost_details,
				request_settings: &self.request_settings,
				parent_id: self.assistant_parent_id,
				fork_index: self.assistant_fork_index,
				is_active_fork: self.active,
				arena_round_id: self.arena_round_id.as_ref(),
			},
		)
		.await
	}

	async fn finalize_turn(&mut self) -> StreamData {
		let marked = self.request_settings.interactive_ui_provider_id;
		self.request_settings.interactive_ui_provider_id = crate::types::served_interactive_provider(&self.state.db, &self.chat_id, marked).await.unwrap_or_else(|error| {
			tracing::error!(%error, "failed to check the interactive UI scope of a routed answer");
			None
		});
		let msg = match self.save_message().await {
			Ok(msg) => msg,
			Err(error) => {
				tracing::error!(%error, "failed to save assistant message");
				return error_event("save_failed", "Failed to save response");
			}
		};
		self.save_tool_executions(&msg.id).await;
		let routed = Message::note_route(&self.state.db, &self.chat_id, &msg.id).await.unwrap_or_else(|error| {
			tracing::error!(%error, message_id = %msg.id, "failed to note a guard route");
			None
		});
		let mut message: ChatMessageResponse = msg.into();
		message.routed_model = routed;
		StreamData::Done { message }
	}

	async fn save_tool_executions(&self, message_id: &Uuid) {
		if !self.all_tool_executions.is_empty()
			&& let Err(error) = ToolExecution::create_for_message_batch(&self.state.db, message_id, &self.all_tool_executions).await {
				tracing::error!(%error, message_id = %message_id, "failed to save tool executions");
			}
	}
}

/// Streams one chat turn to the client as SSE events.
///
/// Omniference records each request's usage and cost through `OxideCostSink`, also when the
/// client disconnects and the stream is dropped mid-request.
pub fn stream_turn(state: Arc<JobState>, turn: PreparedTurn, start_time: Instant) -> impl Stream<Item = Result<Event, Infallible>> {
	let mut subagent_chat = (turn.role == TurnRole::SubagentChat).then(|| SubagentChatTurn {
		state: Arc::clone(&state),
		chat_id: turn.chat_id,
		cancel: turn.cancel.clone(),
		asked: turn.user_message.as_ref().map(|message| message.content.clone()).unwrap_or_default(),
		outcome: TurnOutcome::default(),
	});
	async_stream::stream! {
		let mut events = Box::pin(turn_events(state, turn, start_time));
		while let Some(event) = events.next().await {
			if let Some(chat) = subagent_chat.as_mut() {
				chat.outcome.observe(&event);
			}
			yield sse(event);
		}
		drop(events);
		drop(subagent_chat);
	}
}

/// A turn the user drives in a subagent chat; dropping it, also when the client goes away, stores how it ended and notes
/// what was asked and answered for the main chat.
struct SubagentChatTurn {
	state: Arc<JobState>,
	chat_id: Uuid,
	cancel: CancellationToken,
	asked: String,
	outcome: TurnOutcome,
}

impl Drop for SubagentChatTurn {
	fn drop(&mut self) {
		let status = self.outcome.status(self.cancel.is_cancelled());
		let reply = self.outcome.result();
		let note = (!reply.is_empty()).then(|| format!("User: {}\n\nSubagent: {reply}", self.asked));
		let (state, chat_id) = (Arc::clone(&self.state), self.chat_id);
		let Ok(runtime) = tokio::runtime::Handle::try_current() else {
			return;
		};
		runtime.spawn(async move {
			if let Err(error) = crate::types::Chat::set_subagent_status(&state.db, &chat_id, status).await {
				tracing::error!(%error, "failed to store a subagent's status");
			}
			if let Some(note) = note
				&& let Err(error) = crate::types::Chat::add_subagent_note(&state.db, &chat_id, &note).await
			{
				tracing::error!(%error, "failed to note a subagent turn for its main chat");
			}
		});
	}
}

/// What the turn waits on next.
enum Next {
	Stop,
	Agent(AgentEvent),
	Upstream(Option<StreamEvent>),
}

async fn next_agent_event(agents: &mut Option<Subagents>) -> AgentEvent {
	match agents {
		Some(agents) => agents.recv().await,
		None => std::future::pending().await,
	}
}

/// The state the phases of one turn share; `run` is dropped before `agents`.
struct TurnLoop {
	run: AgentRun,
	agents: Option<Subagents>,
	cancel: CancellationToken,
	stopped: bool,
	failed: bool,
	ended: bool,
}

impl TurnLoop {
	fn over(&self) -> bool {
		self.stopped || self.failed || self.ended
	}

	async fn start_step(
		&mut self,
		engine: &omniference::OmniferenceEngine,
		user_message_id: Option<Uuid>,
	) -> Result<impl Stream<Item = StreamEvent> + Send + Unpin + use<>, Option<Box<StreamData>>> {
		let request = match self.run.next_request().await {
			Ok(request) => request,
			Err(error) => {
				self.failed = true;
				return Err(Some(Box::new(error.event())));
			}
		};
		let started = tokio::select! {
			biased;
			() = self.cancel.cancelled() => None,
			started = engine.chat(request) => Some(started),
		};
		match started {
			None => {
				self.stopped = true;
				Err(None)
			}
			Some(Ok(upstream)) => Ok(upstream),
			Some(Err(error)) => {
				self.run.block_user_message(&error, user_message_id).await;
				self.failed = true;
				Err(Some(Box::new(self.run.chat_failed(&error))))
			}
		}
	}

	fn step<'a, S: Stream<Item = StreamEvent> + Unpin + 'a>(&'a mut self, mut upstream: S) -> impl Stream<Item = StreamData> + 'a {
		async_stream::stream! {
			loop {
				let next = tokio::select! {
					biased;
					() = self.cancel.cancelled() => Next::Stop,
					event = next_agent_event(&mut self.agents) => Next::Agent(event),
					event = upstream.next() => Next::Upstream(event),
				};
				match next {
					Next::Stop => {
						self.stopped = true;
						break;
					}
					Next::Agent(event) => {
						if let Some(agents) = self.agents.as_mut() {
							yield agents.on_event(event).await;
						}
					}
					Next::Upstream(None) => {
						self.ended = true;
						break;
					}
					Next::Upstream(Some(StreamEvent::ToolCallEnd { id, args_json })) => {
						let mut tool = std::pin::pin!(self.tool_step(id, args_json));
						while let Some(data) = tool.next().await {
							yield data;
						}
					}
					Next::Upstream(Some(StreamEvent::Done)) => {
						let mut end = std::pin::pin!(self.end_step());
						while let Some(data) = end.next().await {
							yield data;
						}
						break;
					}
					Next::Upstream(Some(other)) => {
						if let Some(data) = self.run.apply(other) {
							yield data;
						}
					}
				}
			}
		}
	}

	fn tool_step(&mut self, id: String, args_json: serde_json::Value) -> impl Stream<Item = StreamData> + '_ {
		async_stream::stream! {
			yield StreamData::ToolCallEnd { id: id.clone() };
			if let Some(call) = self.run.take_pending_call(id, args_json) {
				let started = Instant::now();
				let result = if !self.run.is_offered_tool(&call.name) {
					AgentRun::refused_unoffered_tool(&call.name)
				} else {
					match self.agents.as_mut().filter(|_| is_agent_tool(&call.name)) {
						Some(agents) => {
							let (event, output) = agents.call(&call).await;
							if let Some(event) = event {
								self.run.allow_step();
								yield event;
							}
							output
						}
						None => match self.run.client_tool(&call).await {
							Some((event, tool_id, pending)) => {
								yield event;
								let result = self.run.await_client_result(&call.id, tool_id, pending).await;
								self.run.checked_document(&call, result).await
							}
							None => self.server_tool(&call).await,
						},
					}
				};
				yield self.run.record_tool_result(call, started, result);
			}
		}
	}

	async fn server_tool(&self, call: &ToolCall) -> ToolOutput {
		match self.run.refuse_browser_tool(call).await {
			Some(refused) => refused,
			None => tokio::select! {
				biased;
				() = self.cancel.cancelled() => ToolOutput {
					output: serde_json::json!({"error": "Stopped by the user"}),
					error: Some("Stopped by the user".to_string()),
					tool_id: None,
					function_id: None,
				},
				output = self.run.run_server_tool(call) => output,
			},
		}
	}

	fn end_step(&mut self) -> impl Stream<Item = StreamData> + '_ {
		async_stream::stream! {
			self.run.close_step();
			let mut results = self.agents.as_mut().map(Subagents::take_finished).unwrap_or_default();
			if self.agents.as_ref().is_some_and(|agents| self.run.waits_for_agents(&results, agents.running())) {
				{
					let mut wait = std::pin::pin!(self.wait_for_agents());
					while let Some(data) = wait.next().await {
						yield data;
					}
				}
				if self.stopped {
					return;
				}
				results = self.agents.as_mut().map(Subagents::take_finished).unwrap_or_default();
			}
			for result in &results {
				yield result.event();
			}
			if let Finish::Stop(event) = self.run.finish_iteration(results).await {
				self.ended = true;
				let finished = matches!(event, StreamData::Done { .. });
				if let (Some(agents), StreamData::Done { message }) = (self.agents.as_mut(), &event) {
					agents.link(&message.id).await;
				}
				yield event;
				if finished
					&& let Some(job) = self.run.title_job()
					&& let Ok(Some(title)) = tokio::spawn(generate_title(job)).await
				{
					yield StreamData::Title { title };
				}
			}
		}
	}

	fn wait_for_agents(&mut self) -> impl Stream<Item = StreamData> + '_ {
		async_stream::stream! {
			if let Some(agents) = self.agents.as_mut() {
				if !agents.has_finished() {
					yield StreamData::WaitingForAgents;
				}
				while !agents.has_finished() {
					let next = tokio::select! {
						biased;
						() = self.cancel.cancelled() => None,
						event = agents.recv() => Some(event),
					};
					let Some(event) = next else {
						self.stopped = true;
						return;
					};
					yield agents.on_event(event).await;
				}
				while let Some(event) = agents.try_recv() {
					yield agents.on_event(event).await;
				}
			}
		}
	}

	fn finish(&mut self) -> impl Stream<Item = StreamData> + '_ {
		async_stream::stream! {
			if let Some(agents) = self.agents.as_mut() {
				for event in agents.shutdown().await {
					yield event;
				}
				if self.stopped || self.failed {
					let results = agents.take_finished();
					for result in &results {
						yield result.event();
					}
					self.run.add_agent_results(results);
				}
			}
			let saved = if self.stopped {
				self.run.stop().await
			} else if self.failed {
				self.run.save_partial().await
			} else {
				None
			};
			if let Some(done) = saved {
				if let (Some(agents), StreamData::Done { message }) = (self.agents.as_mut(), &done) {
					agents.link(&message.id).await;
				}
				yield done;
			}
		}
	}
}

/// The events of one chat turn, from the saved user message to `done` and the title.
///
/// A main turn with subagents goes on as soon as one of them is done: when a step ends with nothing else to do, it waits for
/// the next result, and it ends only when none runs. Its cancel token stops it and every subagent, keeping what they wrote.
pub(crate) fn turn_events(state: Arc<JobState>, mut turn: PreparedTurn, start_time: Instant) -> impl Stream<Item = StreamData> {
	async_stream::stream! {
		if let Some(msg) = &turn.user_message {
			let message: ChatMessageResponse = msg.clone().into();
			yield StreamData::UserMessageSaved { message };
		}

		if let Some(provider_id) = turn.request_settings.interactive_ui_provider_id {
			yield StreamData::InteractiveUi { model_id: turn.model_id, provider_id };
		}
		let engine = ai::get();
		let user_message_id = turn.blockable_message();
		let cancel = turn.cancel.clone();
		let agents = turn.agents.take().map(|setup| Subagents::new(Arc::clone(&state), setup, cancel.clone()));
		let run = AgentRun::new(state, turn, start_time);
		let mut turn_loop = TurnLoop { run, agents, cancel, stopped: false, failed: false, ended: false };
		let notes = turn_loop.agents.as_mut().map(Subagents::take_notes).unwrap_or_default();
		for note in &notes {
			yield note.event();
		}
		turn_loop.run.add_notes(notes);

		while !turn_loop.over() {
			let upstream = match turn_loop.start_step(&engine, user_message_id).await {
				Ok(upstream) => upstream,
				Err(event) => {
					if let Some(event) = event {
						yield *event;
					}
					break;
				}
			};
			let mut step = std::pin::pin!(turn_loop.step(upstream));
			while let Some(data) = step.next().await {
				yield data;
			}
		}

		let mut finish = std::pin::pin!(turn_loop.finish());
		while let Some(data) = finish.next().await {
			yield data;
		}
	}
}
