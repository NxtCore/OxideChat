import type {DeveloperKey, DeveloperRequestLog, KeyStatus} from '~/types/developer';
import type {ChatProtocol} from '~/types/generated/ChatProtocol';

export function keyStatus(key: DeveloperKey): KeyStatus {
	if (key.revoked_at) return 'revoked';
	if (key.expires_at && new Date(key.expires_at).getTime() <= Date.now()) return 'expired';
	if (!key.is_enabled || key.admin_disabled) return 'disabled';
	return 'active';
}

export function maskedKey(key: DeveloperKey): string {
	return `${key.key_prefix}…${key.last_four}`;
}

/** Every gateway base URL and the routes under it, with the model type each serves; a `/models` route lists them all. */
export const GATEWAY_ENDPOINTS = [
	{
		id: 'openai',
		label: 'developer.endpoints.openai',
		path: '/openai/v1',
		hint: null,
		routes: [
			{method: 'POST', path: '/chat/completions', type: 'chat', protocol: 'chat'},
			{method: 'POST', path: '/responses', type: 'chat', protocol: 'responses'},
			{method: 'POST', path: '/embeddings', type: 'embedding'},
			{method: 'POST', path: '/rerank', type: 'reranking'},
			{method: 'POST', path: '/decisions', type: 'decision'},
			{method: 'POST', path: '/images/generations', type: 'image'},
			{method: 'POST', path: '/images/edits', type: 'image'},
			{method: 'POST', path: '/audio/transcriptions', type: 'transcription'},
			{method: 'POST', path: '/audio/translations', type: 'transcription'},
			{method: 'POST', path: '/audio/speech', type: 'speech'},
			{method: 'GET', path: '/models', type: null},
		],
	},
	{
		id: 'anthropic',
		label: 'developer.endpoints.anthropic',
		path: '/anthropic/v1',
		hint: 'developer.endpoints.anthropic_hint',
		routes: [
			{method: 'POST', path: '/messages', type: 'chat', protocol: 'messages'},
			{method: 'GET', path: '/models', type: null},
		],
	},
] as const;

export const CHAT_PROTOCOLS: ChatProtocol[] = ['chat', 'responses', 'messages'];

/** The chat protocol each provider kind speaks itself (Omniference's `ProviderKind::chat_protocol`); null for kinds with an API of their own. */
export const KIND_CHAT_PROTOCOL: Record<string, ChatProtocol | null> = {
	OPENAI: 'responses',
	OPENROUTER: 'responses',
	CORTECS: 'responses',
	OPENAI_COMPAT: 'chat',
	MISTRAL: 'responses',
	ANTHROPIC: 'messages',
	GOOGLE: null,
	CUSTOM: null,
};

/** The path Omniference appends to a provider's base URL for each chat protocol. */
export const UPSTREAM_PATHS: Record<ChatProtocol, string> = {
	chat: '/v1/chat/completions',
	responses: '/v1/responses',
	messages: '/v1/messages',
};

/** The gateway route that takes requests in `protocol`, e.g. `POST /anthropic/v1/messages`. */
export function gatewayRoute(protocol: ChatProtocol): string {
	for (const endpoint of GATEWAY_ENDPOINTS) {
		const route = endpoint.routes.find(entry => 'protocol' in entry && entry.protocol === protocol);
		if (route) return `${route.method} ${endpoint.path}${route.path}`;
	}
	return protocol;
}

export function routesForType(type: string): string[] {
	return GATEWAY_ENDPOINTS.flatMap(endpoint => endpoint.routes.filter(route => route.type === type).map(route => `${route.method} ${endpoint.path}${route.path}`));
}

export function gatewayBaseUrl(): string {
	return `${window.location.origin}/openai/v1`;
}

export function gatewaySnippets(baseUrl: string, body: Record<string, unknown>): Record<'curl' | 'python' | 'javascript', string> {
	const json = JSON.stringify(body, null, 2);
	const python = json.replaceAll(': true', ': True').replaceAll(': false', ': False');
	return {
		curl: `curl ${baseUrl}/chat/completions \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${json.replaceAll("'", "'\\''")}'`,
		python: `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="YOUR_API_KEY",
)

response = client.chat.completions.create(**${python})
print(response)`,
		javascript: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${baseUrl}",
  apiKey: "YOUR_API_KEY",
});

const response = await client.chat.completions.create(${json});
console.log(response);`,
	};
}

export function formatLatency(value: number | null): string {
	if (value === null) return '–';
	return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${value} ms`;
}

export function requestLogsCsv(logs: DeveloperRequestLog[]): string {
	const headers = [
		'created_at',
		'public_model_id',
		'request_type',
		'status',
		'status_code',
		'error_category',
		'request_id',
		'provider',
		'streaming',
		'latency_ms',
		'time_to_first_token_ms',
		'finish_reason',
		'input_tokens',
		'output_tokens',
		'reasoning_tokens',
		'cost_total',
		'team_id',
		'api_key_id',
		'model_id',
	];
	const escape = (value: string) => (value.includes(',') || value.includes('"') || value.includes('\n') ? '"' + value.replaceAll('"', '""') + '"' : value);
	const rows = logs.map(log =>
		[
			log.created_at,
			log.public_model_id,
			log.request_type,
			log.status,
			log.status_code ?? '',
			log.error_category ?? '',
			log.request_id ?? '',
			log.provider ?? '',
			log.streaming,
			log.latency_ms ?? '',
			log.time_to_first_token_ms ?? '',
			log.finish_reason ?? '',
			log.input_tokens,
			log.output_tokens,
			log.reasoning_tokens,
			log.cost_total,
			log.team_id ?? '',
			log.api_key_id ?? '',
			log.model_id ?? '',
		]
			.map(value => escape(String(value)))
			.join(',')
	);
	return [headers.join(','), ...rows].join('\n');
}

export function downloadFile(filename: string, content: string, mimeType: string): void {
	const url = URL.createObjectURL(new Blob([content], {type: mimeType}));
	const link = document.createElement('a');
	link.href = url;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(url);
}
