import {sessionAbortController} from './inflight';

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
	const host = parsed.hostname.replace(/\.+$/, '').toLowerCase();
	return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost') || host.endsWith('.local');
}

async function readResponse(res: Response, expectedId: number): Promise<any> {
	if (!res.ok) throw new Error(`MCP server returned HTTP ${res.status}`);
	const text = await res.text();
	if (!(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
		if (!text.trim()) throw new Error('Empty JSON-RPC response');
		return JSON.parse(text);
	}
	for (const block of text.split(/\r?\n\r?\n/)) {
		const dataLines: string[] = [];
		for (const line of block.split(/\r?\n/)) {
			if (line.startsWith('data:')) {
				dataLines.push(line.slice(5).trimStart());
			}
		}
		const payload = dataLines.join('\n').trim();
		if (!payload) continue;
		try {
			const msg = JSON.parse(payload);
			if (msg && typeof msg === 'object' && msg.id === expectedId) {
				return msg;
			}
		} catch {}
	}
	throw new Error('No matching JSON-RPC response found in SSE stream');
}

export async function localMcpRequest(config: LocalMcpConfig, method: string, params?: object, signal?: AbortSignal): Promise<any> {
	if (signal) return exchange(config, method, params, signal);
	const controller = sessionAbortController();
	try {
		return await exchange(config, method, params, controller.signal);
	} finally {
		controller.abort();
	}
}

async function exchange(config: LocalMcpConfig, method: string, params: object | undefined, signal: AbortSignal) {
	if (!config.url) throw new Error('MCP server has no URL configured');
	if (!isLocalMcpUrl(config.url)) throw new Error('MCP server URL is not a local address');
	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		Accept: 'application/json, text/event-stream',
		'MCP-Protocol-Version': PROTOCOL_VERSION,
		...(config.headers ?? {}),
	};
	const post = async (body: object) => {
		signal.throwIfAborted();
		return fetch(config.url!, {
			signal,
			method: 'POST',
			headers,
			body: JSON.stringify({jsonrpc: '2.0', ...body}),
			redirect: 'error',
			credentials: 'omit',
		});
	};

	const init = await post({id: 1, method: 'initialize', params: {protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: {name: 'OxideChat', version: '0.1.0'}}});
	const sessionId = init.headers.get('mcp-session-id');
	const initData = await readResponse(init, 1);
	if (initData.error) throw new Error(initData.error.message ?? 'MCP initialize failed');
	if (sessionId) headers['Mcp-Session-Id'] = sessionId;
	await post({method: 'notifications/initialized'}).catch(() => undefined);

	const data = await readResponse(await post({id: 2, method, params}), 2);
	if (data.error) throw new Error(data.error.message ?? `MCP ${method} failed`);
	return data.result;
}
