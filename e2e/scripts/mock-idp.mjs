import http from 'node:http';
import {createHash} from 'node:crypto';

const port = Number(process.env.MOCK_IDP_PORT ?? 3104);
const origin = `http://127.0.0.1:${port}`;
const ACCESS_TOKEN = 'mock-idp-access-token';

// An MCP server whose users sign in with OAuth (MCP authorization spec): each sign-in gets a new account number.
const mcpCodes = new Map();
let mcpAccounts = 0;

function mcpAccountOf(req) {
	const match = /^Bearer mcp-at-(\d+)$/.exec(req.headers.authorization ?? '');
	return match ? Number(match[1]) : null;
}

async function oauthMcp(req, res, url) {
	if (url.pathname === '/.well-known/oauth-protected-resource/mcp') {
		return json(res, 200, {resource: `${origin}/mcp`, authorization_servers: [`${origin}/mcp-auth`], scopes_supported: ['mcp']});
	}
	if (url.pathname === '/.well-known/oauth-authorization-server/mcp-auth') {
		return json(res, 200, {
			issuer: `${origin}/mcp-auth`,
			authorization_endpoint: `${origin}/mcp-auth/authorize`,
			token_endpoint: `${origin}/mcp-auth/token`,
			registration_endpoint: `${origin}/mcp-auth/register`,
		});
	}
	if (url.pathname === '/mcp-auth/register' && req.method === 'POST') return json(res, 201, {client_id: 'mcp-client'});
	if (url.pathname === '/mcp-auth/authorize') {
		const target = new URL(url.searchParams.get('redirect_uri') ?? '');
		target.searchParams.set('state', url.searchParams.get('state') ?? '');
		if (!url.searchParams.get('code_challenge') || url.searchParams.get('resource') !== `${origin}/mcp`) {
			target.searchParams.set('error', 'invalid_request');
		} else {
			const code = `mcp-code-${++mcpAccounts}`;
			mcpCodes.set(code, {account: mcpAccounts, challenge: url.searchParams.get('code_challenge')});
			target.searchParams.set('code', code);
		}
		res.writeHead(302, {location: target.toString()});
		return res.end();
	}
	if (url.pathname === '/mcp-auth/token' && req.method === 'POST') {
		const form = new URLSearchParams(await readBody(req));
		if (form.get('grant_type') === 'refresh_token') {
			const account = /^mcp-rt-(\d+)$/.exec(form.get('refresh_token') ?? '')?.[1];
			if (!account) return json(res, 400, {error: 'invalid_grant'});
			return json(res, 200, {access_token: `mcp-at-${account}`, token_type: 'Bearer', expires_in: 3600});
		}
		const issued = mcpCodes.get(form.get('code'));
		const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
		if (!issued || issued.challenge !== challenge || form.get('client_id') !== 'mcp-client') return json(res, 400, {error: 'invalid_grant'});
		mcpCodes.delete(form.get('code'));
		const idToken = `e30.${Buffer.from(JSON.stringify({email: `account-${issued.account}@e2e.test`})).toString('base64url')}.sig`;
		return json(res, 200, {access_token: `mcp-at-${issued.account}`, refresh_token: `mcp-rt-${issued.account}`, token_type: 'Bearer', expires_in: 3600, id_token: idToken});
	}
	if (url.pathname === '/mcp' && req.method === 'POST') {
		const account = mcpAccountOf(req);
		if (account === null) {
			res.writeHead(401, {'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`});
			return res.end();
		}
		const request = JSON.parse((await readBody(req)) || '{}');
		if (request.id === undefined) {
			res.writeHead(202);
			return res.end();
		}
		const results = {
			initialize: {protocolVersion: '2025-06-18', capabilities: {tools: {}}, serverInfo: {name: 'oauth-mcp', version: '1'}},
			'tools/list': {tools: [{name: 'whoami', description: 'Names the signed-in account', inputSchema: {type: 'object', properties: {}}}]},
			'tools/call': {content: [{type: 'text', text: `account-${account}@e2e.test`}]},
		};
		return json(res, 200, {jsonrpc: '2.0', id: request.id, result: results[request.method] ?? {}});
	}
	return false;
}

let profile = {sub: 'idp-user-1', email: 'idp-user@e2e.test', email_verified: true, name: 'Idp User'};
let lastTokenRequest = null;

function readBody(req) {
	return new Promise(resolve => {
		const chunks = [];
		req.on('data', chunk => chunks.push(chunk));
		req.on('end', () => resolve(Buffer.concat(chunks).toString()));
	});
}

function json(res, status, body) {
	res.writeHead(status, {'content-type': 'application/json'});
	res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
	const url = new URL(req.url ?? '/', origin);

	if (url.pathname === '/health') return json(res, 200, {ok: true});
	if ((await oauthMcp(req, res, url)) !== false) return;

	if (url.pathname === '/.well-known/openid-configuration') {
		return json(res, 200, {issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, userinfo_endpoint: `${origin}/userinfo`});
	}

	if (url.pathname === '/authorize') {
		const target = new URL(url.searchParams.get('redirect_uri') ?? '');
		target.searchParams.set('code', 'mock-code');
		target.searchParams.set('state', url.searchParams.get('state') ?? '');
		res.writeHead(302, {location: target.toString()});
		return res.end();
	}

	if (url.pathname === '/token' && req.method === 'POST') {
		const form = new URLSearchParams(await readBody(req));
		lastTokenRequest = {grant_type: form.get('grant_type'), code: form.get('code'), has_code_verifier: Boolean(form.get('code_verifier')), authorization: req.headers.authorization ?? null};
		if (form.get('code') !== 'mock-code' || !form.get('code_verifier')) return json(res, 400, {error: 'invalid_grant'});
		return json(res, 200, {access_token: ACCESS_TOKEN, token_type: 'Bearer', expires_in: 3600});
	}

	if (url.pathname === '/userinfo') {
		if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) return json(res, 401, {error: 'invalid_token'});
		return json(res, 200, profile);
	}

	if (url.pathname === '/profile' && req.method === 'POST') {
		profile = JSON.parse(await readBody(req));
		return json(res, 200, profile);
	}

	if (url.pathname === '/last-token-request') return json(res, 200, lastTokenRequest);

	json(res, 404, {error: 'not_found'});
});

server.listen(port, '127.0.0.1', () => console.log(`[mock-idp] listening on ${origin}`));
