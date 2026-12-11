const PROTOCOL_VERSION = '2025-06-18';

export interface LocalMcpConfig {
	url?: string;
	headers?: Record<string, string>;
}

export function isLocalMcpUrl(url: string | undefined): boolean {
	let parsed: URL;
	try {
		parsed = new URL((url ?? '').trim());
	} catch {
		return false;
	}
	if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return false;
	const host = parsed.hostname.replace(/\.$/, '').toLowerCase();
	return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost') || host.endsWith('.local');
}

async function readResponse(res: Response): Promise<any> {
	if (!res.ok) throw new Error(`MCP server returned HTTP ${res.status}`);
	const text = await res.text();
	if (!(res.headers.get('content-type') ?? '').includes('text/event-stream')) return text.trim() ? JSON.parse(text) : {};
	for (const line of text.split('\n')) {
		const payload = line.startsWith('data:') ? line.slice(5).trim() : '';
		if (!payload) continue;
		try {
			return JSON.parse(payload);
		} catch {}
	}
	throw new Error('No JSON-RPC response found in SSE stream');
}

export async function localMcpRequest(config: LocalMcpConfig, method: string, params?: object): Promise<any> {
	if (!config.url) throw new Error('MCP server has no URL configured');
	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		Accept: 'application/json, text/event-stream',
		'MCP-Protocol-Version': PROTOCOL_VERSION,
		...(config.headers ?? {}),
	};
	const post = (body: object) => fetch(config.url!, {method: 'POST', headers, body: JSON.stringify({jsonrpc: '2.0', ...body})});

	const init = await post({id: 1, method: 'initialize', params: {protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: {name: 'OxideChat', version: '0.1.0'}}});
	const sessionId = init.headers.get('mcp-session-id');
	const initData = await readResponse(init);
	if (initData.error) throw new Error(initData.error.message ?? 'MCP initialize failed');
	if (sessionId) headers['Mcp-Session-Id'] = sessionId;
	await post({method: 'notifications/initialized'}).catch(() => undefined);

	const data = await readResponse(await post({id: 2, method, params}));
	if (data.error) throw new Error(data.error.message ?? `MCP ${method} failed`);
	return data.result;
}
