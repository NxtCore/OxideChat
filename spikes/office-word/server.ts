import {createHash, randomBytes} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {icon} from './icon.ts';
import {manifest} from './manifest.ts';

const root = import.meta.dir;
const port = Number(process.env.PORT ?? 3200);
const origin = new URL(process.env.PUBLIC_ORIGIN ?? `http://localhost:${port}`).origin;
const upstream = new URL(process.env.UPSTREAM ?? 'http://127.0.0.1:3100').origin;
const displayName = process.env.ADDIN_NAME ?? 'OxideChat test';
const officeScript = process.env.OFFICE_JS ?? 'https://appsforoffice.microsoft.com/lib/1/hosted/office.js';
const resultsDir = process.env.RESULTS_DIR ?? path.join(root, 'results');

const COOKIE = 'oxidechat_session';
const TOKEN_PREFIX = 'spike_';
const MAX_BODY = 512 * 1024;
const MICROSOFT = ['officeapps.live.com', 'live.com', 'office.com', 'office365.com', 'office.net', 'microsoft.com', 'microsoft365.com', 'sharepoint.com', 'cloud.microsoft'].map(host => `https://*.${host}`).join(' ');

const csp = [
	"default-src 'self'",
	`script-src 'self' ${new URL(officeScript, origin).origin} https://*.cdn.office.net https://ajax.aspnetcdn.com`,
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob:",
	"connect-src 'self'",
	"form-action 'self'",
	"base-uri 'self'",
	"object-src 'none'",
	`frame-ancestors 'self' ${process.env.FRAME_ANCESTORS ?? MICROSOFT}`,
	'report-uri /office/api/csp-report',
].join('; ');
const cspHeader = process.env.CSP_MODE === 'report' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';

const sessions = new Map<string, string>();
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

function sessionCookie(request: Request): string | undefined {
	return request.headers
		.get('cookie')
		?.split(';')
		.map(part => part.trim())
		.find(part => part.startsWith(`${COOKIE}=`));
}

function bearerCookie(request: Request): string | undefined {
	const header = request.headers.get('authorization');
	return header?.startsWith(`Bearer ${TOKEN_PREFIX}`) ? sessions.get(hash(header.slice(7))) : undefined;
}

const built = await Bun.build({entrypoints: ['word', 'auth'].map(name => path.join(root, 'pane', `${name}.ts`)), target: 'browser'});
if (!built.success) throw new AggregateError(built.logs, 'The pane did not build');
const scripts = new Map(await Promise.all(built.outputs.map(async output => [path.basename(output.path), await output.text()] as const)));

const officeHeaders = (type: string) => ({
	'Content-Type': type,
	'Cache-Control': 'no-store',
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'strict-origin-when-cross-origin',
	[cspHeader]: csp,
});

async function createSession(request: Request): Promise<Response> {
	const cookie = sessionCookie(request);
	if (request.headers.get('x-office-spike') !== '1' || request.headers.get('origin') !== origin) return new Response(null, {status: 403});
	if (!cookie) return new Response(null, {status: 401});
	const me = await fetch(`${upstream}/api/v1/users/@me`, {headers: {cookie}});
	if (!me.ok) return new Response(null, {status: 401});
	const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
	sessions.set(hash(token), cookie);
	return Response.json({token});
}

async function saveResults(request: Request): Promise<Response> {
	if (!bearerCookie(request)) return new Response(null, {status: 401});
	const text = await request.text();
	if (text.length > MAX_BODY) return new Response(null, {status: 413});
	const report = JSON.parse(text) as {platform?: string};
	const platform = String(report.platform ?? 'unknown').replace(/[^\w-]/g, '').slice(0, 40);
	const file = `${platform}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
	await mkdir(resultsDir, {recursive: true});
	await Bun.write(path.join(resultsDir, file), JSON.stringify(report, null, 2));
	console.log(`[results] ${file}`);
	return Response.json({file});
}

async function office(request: Request, url: URL): Promise<Response> {
	const name = url.pathname.slice('/office/'.length);
	if (request.method === 'POST') {
		if (name === 'api/session') return createSession(request);
		if (name === 'api/results') return saveResults(request);
		if (name === 'api/csp-report') {
			console.log('[csp]', (await request.text()).slice(0, 2000));
			return new Response(null, {status: 204});
		}
	}
	if (name === 'manifest.xml') {
		return new Response(manifest(origin, displayName), {headers: {'Content-Type': 'application/xml', 'Content-Disposition': 'attachment; filename="office-word-spike.xml"'}});
	}
	const size = /^icon-(16|32|64|80)\.png$/.exec(name)?.[1];
	if (size) return new Response(new Uint8Array(icon(Number(size))), {headers: {'Content-Type': 'image/png'}});
	const script = scripts.get(name);
	if (script !== undefined) return new Response(script, {headers: officeHeaders('text/javascript; charset=utf-8')});
	if (['word.html', 'auth.html'].includes(name)) {
		const html = await Bun.file(path.join(root, 'pane', name)).text();
		return new Response(html.replace('%OFFICE_JS%', officeScript), {headers: officeHeaders('text/html; charset=utf-8')});
	}
	if (['history-save.js', 'return.js', 'style.css'].includes(name)) {
		return new Response(Bun.file(path.join(root, 'pane', name)), {headers: officeHeaders(name.endsWith('css') ? 'text/css' : 'text/javascript; charset=utf-8')});
	}
	return new Response('Not found', {status: 404});
}

async function proxy(request: Request, url: URL): Promise<Response> {
	const headers = new Headers(request.headers);
	headers.delete('host');
	const authorization = headers.get('authorization');
	if (authorization?.startsWith(`Bearer ${TOKEN_PREFIX}`)) {
		if (url.pathname.startsWith('/api/v1/admin')) return new Response(null, {status: 403});
		const cookie = bearerCookie(request);
		if (!cookie) return new Response(null, {status: 401});
		headers.delete('authorization');
		headers.set('cookie', cookie);
	}
	const returnsToOffice = url.pathname === '/auth/login' && url.searchParams.get('redirect')?.startsWith('/office/');
	if (returnsToOffice) headers.set('accept-encoding', 'identity');
	const response = await fetch(upstream + url.pathname + url.search, {
		method: request.method,
		headers,
		body: request.body,
		redirect: 'manual',
		decompress: false,
		signal: request.signal,
	});
	if (!returnsToOffice || !response.headers.get('content-type')?.includes('text/html')) return response;
	const responseHeaders = new Headers(response.headers);
	responseHeaders.delete('content-length');
	const html = await response.text();
	return new Response(html.replace('</head>', '<script src="/office/return.js"></script></head>'), {status: response.status, headers: responseHeaders});
}

const tls = process.env.TLS_CERT && process.env.TLS_KEY ? {cert: Bun.file(process.env.TLS_CERT), key: Bun.file(process.env.TLS_KEY)} : undefined;

Bun.serve({
	port,
	hostname: process.env.HOST ?? '127.0.0.1',
	idleTimeout: 0,
	tls,
	async fetch(request) {
		const url = new URL(request.url);
		try {
			return url.pathname.startsWith('/office/') ? await office(request, url) : await proxy(request, url);
		} catch (error) {
			console.error(`[error] ${request.method} ${url.pathname}`, error);
			return new Response('The test server could not answer', {status: 502});
		}
	},
});

console.log(`Pane      ${origin}/office/word.html`);
console.log(`Manifest  ${origin}/office/manifest.xml`);
console.log(`OxideChat ${upstream}`);
if (!origin.startsWith('https://')) console.log('Word only loads add-ins over HTTPS: set PUBLIC_ORIGIN to the https:// address of this server.');
