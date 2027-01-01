import type {ArenaRoundResponse} from './generated/ArenaRoundResponse';
import type {Chat} from './generated/Chat';
import type {ParentChat} from './generated/ParentChat';
import type {SubagentStatus} from './generated/SubagentStatus';
import type {SubagentSummary} from './generated/SubagentSummary';
import type {CreateChatRequest as GeneratedCreateChatRequest} from './generated/CreateChatRequest';
import type {CreateChatShareRequest as GeneratedCreateChatShareRequest} from './generated/CreateChatShareRequest';
import type {CreateMcpServerRequest as GeneratedCreateMcpServerRequest} from './generated/CreateMcpServerRequest';
import type {CreateWorkspaceRequest as GeneratedCreateWorkspaceRequest} from './generated/CreateWorkspaceRequest';
import type {ShareVisibility} from './generated/ShareVisibility';
import type {ThemeCssVars} from './generated/ThemeCssVars';
import type {UpdateChatShareRequest as GeneratedUpdateChatShareRequest} from './generated/UpdateChatShareRequest';

export type {Chat} from './generated/Chat';
export type {ChatSearchResult} from './generated/ChatSearchResult';
export type {ChatSearchHighlights} from './generated/ChatSearchHighlights';
export type {ImportChatsResponse} from './generated/ImportChatsResponse';
export type {ImportWarning} from './generated/ImportWarning';
export type {ImportWarningReason} from './generated/ImportWarningReason';
export type {ParentChat, SubagentStatus, SubagentSummary};

/** What the open tab saw of a subagent while it ran. */
export interface SubagentLive {
	status: SubagentStatus;
	agent: string;
	modelId: string;
	task: string;
	/** The tool it runs, or `writing` while it streams text. */
	activity: string | null;
	result: string | null;
	startedAt: number;
	finishedAt: number | null;
}
export type {ChatSampling} from './generated/ChatSampling';
export type {Base} from './generated/Base';
export type {Role} from './generated/Role';
export type {UserPreferences} from './generated/UserPreferences';
export type {ProviderResponse} from './generated/ProviderResponse';
export type {ProviderOption} from './generated/ProviderOption';
export type {ProviderOptionsResponse} from './generated/ProviderOptionsResponse';
export type {ThemeCssVars} from './generated/ThemeCssVars';
export type {TeamSummary} from './generated/TeamSummary';
export type {TeamList} from './generated/TeamList';
export type {TeamRole} from './generated/TeamRole';
export type {TeamMember} from './generated/TeamMember';
export type {TeamDetailed} from './generated/TeamDetailed';
export type {ProviderTab} from './generated/ProviderTab';
export type {Workspace} from './generated/Workspace';
export type {McpServer} from './generated/McpServer';
export type {UpdateMcpServerRequest} from './generated/UpdateMcpServerRequest';
export type {UpdateChatRequest} from './generated/UpdateChatRequest';
export type {ChatShareResponse} from './generated/ChatShareResponse';
export type {ChatShareSnapshot} from './generated/ChatShareSnapshot';
export type {ShareVisibility};
export type {SharedChatResponse} from './generated/SharedChatResponse';
export type {SharedMessageSnapshot} from './generated/SharedMessageSnapshot';
export type {UpdatePreferencesRequest} from './generated/UpdatePreferencesRequest';
export type {ModelList} from './generated/ModelList';
export type {ModelListAdmin} from './generated/ModelListAdmin';
export type {GlobalConfig} from './generated/GlobalConfig';
export type {DeleteWorkspaceOptions} from './generated/DeleteWorkspaceOptions';
export type {WorkspaceDeleteAction} from './generated/WorkspaceDeleteAction';
export type {UserListResponse} from './generated/UserListResponse';
export type {UserResponse} from './generated/UserResponse';
export type {SendMessageRequest} from './generated/SendMessageRequest';
export type {Page as PaginatedResponse} from './generated/Page';
export type {McpDiscoveryResult} from './generated/McpDiscoveryResult';
export type {UpdateWorkspaceRequest} from './generated/UpdateWorkspaceRequest';

export type CreateChatRequest = Omit<GeneratedCreateChatRequest, 'is_temporary'> & {is_temporary?: boolean};

export type CreateChatShareRequest = Omit<GeneratedCreateChatShareRequest, 'visibility'> & {visibility?: ShareVisibility};

export type UpdateChatShareRequest = Omit<GeneratedUpdateChatShareRequest, 'refresh_snapshot'> & {refresh_snapshot?: boolean};

export type CreateWorkspaceRequest = Omit<GeneratedCreateWorkspaceRequest, 'is_default'> & {is_default?: boolean};

export type CreateMcpServerRequest = Omit<GeneratedCreateMcpServerRequest, 'is_enabled'> & {is_enabled?: boolean};

export interface ToolCallState {
	name: string;
	args: string;
	output?: any;
	error?: string;
	isExecuting: boolean;
}

export interface ChatMessageToolCall {
	tool_call_id: string;
	tool_name: string;
	input_args: string;
	output: string | null;
	error: string | null;
	execution_ms: number | null;
	tool_id: string | null;
	tool_function: string | null;
}

export interface ChatMessageRequestSettings {
	interactive_ui_provider_id?: string;
	model_key?: string | null;
	provider_slug?: string | null;
	provider_routing_mode?: 'prefer' | 'lock' | string | null;
	enabled_tools?: string[];
	/** The Office app whose pane sent the message. */
	office_app?: 'word';
}

export type ChatMessageContentPart =
	| {type: 'text'; text: string}
	| {type: 'reasoning'; text: string}
	| {type: 'image'; image_id: string}
	| {type: 'file'; attachment_id: string; filename: string}
	| {type: 'tool_call'; id: string; name: string; arguments: string}
	| {type: 'tool_result'; tool_call_id: string}
	| {type: 'agent_result'; agent_id: string; agent: string; status: SubagentStatus; result: string};

export interface ChatMessage {
	id: string;
	chat_id?: string;
	client_id?: string;
	role: 'user' | 'assistant' | 'system';
	content: string;
	reasoning_content: string | null;
	model_id: string | null;
	model_key: string | null;
	content_parts?: ChatMessageContentPart[] | null;
	cost_details: {
		input: string | null;
		output: string | null;
		reasoning: string | null;
		total: string | null;
	};
	usage_details: {
		input_tokens: number | null;
		output_tokens: number | null;
		reasoning_tokens: number | null;
		latency_ms: number | null;
		reasoning_latency_ms: number | null;
		cached_input_tokens?: number | null;
		cache_write_tokens?: number | null;
		time_to_first_token_ms?: number | null;
		generation_ms?: number | null;
		finish_reason?: 'stop' | 'length' | 'tool_calls' | 'content_filter' | null;
		steps?: number | null;
	};
	reasoning_details: {
		effort: string | null;
		budget_tokens: number | null;
	};
	request_settings: ChatMessageRequestSettings;
	tool_calls: Array<ChatMessageToolCall>;
	created_at: string;
	// Fork support
	parent_id: string | null;
	fork_index: number;
	sibling_count: number;
	arena_round_id?: string | null;
	/** Set on the placeholder of a turn a guardrail refused: the message the user sees. */
	guard_blocked?: string | null;
	/** Client-side stream failure metadata preserved alongside any partial output. */
	stream_error?: ChatStreamError | null;
	/** Set on the placeholder of a regeneration: the saved answer it replaces. */
	regenerate_from_message_id?: string;
	/** A guardrail refused this user message after it was stored. */
	blocked?: boolean;
	/** Saved interactive UI component state for this assistant message. */
	ui_state?: Record<string, unknown>;
	/** The model a guardrail sent this answer to instead of the chosen one. */
	routed_model?: {id: string; name: string} | null;
}

export interface ChatStreamError {
	code?: string | null;
	message: string;
}

export interface ActiveChatStream {
	chatId: string;
	userMessage: ChatMessage | null;
	assistantMessage: ChatMessage;
	arenaRound: ArenaRoundState | null;
	waitingForAgents: boolean;
	contextTokens: number | null;
}

export interface ChatWithMessages {
	chat: Chat;
	messages: ChatMessage[];
	pending_arena_round: ArenaRoundResponse | null;
	knowledge_base_ids?: string[];
	/** The user's MCP accounts this chat may not use. */
	excluded_mcp_connection_ids?: string[];
	/** The subagents of the chat's active fork; for a subagent chat, those of its main chat. */
	subagents: SubagentSummary[];
	/** The main chat of a subagent chat. */
	parent: ParentChat | null;
}

export interface ArenaCandidate {
	message: ChatMessage;
	label: string;
	model_name: string | null;
	failed: boolean;
}

export interface ArenaRoundState {
	id: string;
	user_message_id: string | null;
	decided: boolean;
	stream_responses: boolean;
	show_reasoning: boolean;
	candidates: ArenaCandidate[];
}

export type StreamingAnimation = 'fade' | 'typewriter' | 'slide' | 'none';

export interface FetchedTheme {
	name: string;
	preset: {cssVars: ThemeCssVars};
	url: string;
	error?: string;
	type: 'custom' | 'built-in';
}

export interface ChatListParams {
	workspace_id?: string;
	include_archived?: boolean;
	size?: number;
}
