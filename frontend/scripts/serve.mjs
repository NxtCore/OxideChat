// Serves the packaged app with the web app's public files and forwards the API, as nginx.conf does.
// PORT (3200) and API (http://127.0.0.1:3000) can be set in the environment, the port also with `--port`.
// It answers only this computer; `--host=0.0.0.0` lets phones in the same network connect too.
// `--dev` runs `nsh dev` on the next port and serves that instead, because it has neither the public files nor
// an answer for a host name such as `oxidechat.local`.
import {createReadStream, existsSync, readFileSync, statSync} from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import {isIP} from 'node:net';
import {networkInterfaces} from 'node:os';
import {extname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {startNsh} from './nsh.mjs';
import {requestPath} from './request-path.mjs';

const here = join(fileURLToPath(import.meta.url), '../..');
const icons = join(here, '../legacy/node_modules/@lobehub/icons-static-svg/icons');
const api = new URL(process.env.API ?? 'http://127.0.0.1:3000');
const {values: options} = parseArgs({options: {dev: {type: 'boolean'}, host: {type: 'string', default: '127.0.0.1'}, port: {type: 'string'}}});
const port = Number(options.port ?? process.env.PORT ?? 3200);
const open = `${options.host === '0.0.0.0' ? '127.0.0.1' : options.host}:${port}`;
const dev = options.dev ? new URL(`http://127.0.0.1:${port + 1}`) : null;
const app = join(here, '.nsh/web/OxideChat');
const roots = [...(dev ? [] : [app]), join(here, '../legacy/public')];
const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.wasm': 'application/wasm',
	'.svg': 'image/svg+xml',
	'.woff2': 'font/woff2',
	'.json': 'application/json',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.txt': 'text/plain',
};

const isFile = path => existsSync(path) && statSync(path).isFile();

const SENSITIVE = /(?:^|[/\\])(?:\.env(?:\.|$)|keys[/\\]|[^/\\]+\.(?:secret|key|pem|crt|p12|pfx|jks|keystore|mobileprovision)$|nsh\.json$)/i;
const isSensitive = path => SENSITIVE.test(path);

function forward(req, target, headers) {
	const {request} = target.protocol === 'https:' ? https : http;
	return request({host: target.hostname, port: target.port, method: req.method, path: req.url, headers: {...req.headers, ...headers}});
}

function proxy(req, res, target, headers) {
	const upstream = forward(req, target, headers);
	upstream.on('response', reply => {
		res.writeHead(reply.statusCode ?? 502, reply.headers);
		reply.pipe(res);
	});
	upstream.on('error', error => {
		console.error(`${target.origin}: ${error.message || error.code}`);
		if (!res.headersSent) res.writeHead(502, {'content-type': 'text/plain'});
		res.end(`proxy error: ${error.message || error.code}`);
	});
	res.on('close', () => upstream.destroy());
	req.pipe(upstream);
}

// The hosts Nuxt's dev server accepts. Others are refused, so that no web page can reach the dev server under a name of its own.
function isLocal(host = '') {
	const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
	return isIP(name) > 0 || /^(localhost|[\w.-]+\.local)$/i.test(name);
}

function answer(req, res) {
	if (dev && !isLocal(req.headers.host)) return res.writeHead(403).end();
	const path = requestPath(req.url);
	if (path === null) return res.writeHead(400).end();
	if (isSensitive(path)) return res.writeHead(403).end();
	if (/^\/(api|openai|anthropic)\/|^\/health$/.test(path)) return proxy(req, res, api, {host: api.host, 'x-forwarded-for': req.socket.remoteAddress ?? ''});
	const file = path.startsWith('/icons/providers/') ? join(icons, path.slice('/icons/providers/'.length)) : roots.map(root => join(root, path)).find(isFile);
	if (file && isFile(file) && !isSensitive(file)) {
		const hashed = /\.[0-9a-f]{10}\./.test(file);
		res.writeHead(200, {
			'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
			'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
		});
		return createReadStream(file).pipe(res);
	}
	if (path.startsWith('/icons/providers/')) return res.writeHead(404).end();
	if (dev) return proxy(req, res, dev, {host: dev.host});
	if (extname(path) && !(req.headers.accept ?? '').includes('text/html')) return res.writeHead(404).end();
	res.writeHead(200, {'content-type': TYPES['.html'], 'cache-control': 'no-cache'});
	res.end(readFileSync(join(app, 'index.html')));
}

function upgrade(req, socket, head) {
	if (!isLocal(req.headers.host) || (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)) return socket.destroy();
	const upstream = forward(req, dev, {host: dev.host, origin: dev.origin});
	upstream.on('upgrade', (reply, target, first) => {
		const lines = reply.rawHeaders.flatMap((name, i, all) => (i % 2 ? [] : `${name}: ${all[i + 1]}`));
		socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`);
		socket.write(first);
		target.write(head);
		socket.pipe(target).pipe(socket);
		target.on('error', () => socket.destroy());
		socket.on('error', () => target.destroy());
	});
	upstream.on('response', () => socket.destroy());
	upstream.on('error', () => socket.destroy());
	upstream.end();
}

function serveNsh() {
	const nsh = startNsh(['dev', 'main.tsx', '--target', 'web', '--host', dev.hostname, '--port', dev.port], line => console.error(line.replaceAll(dev.host, open)));
	nsh.on('exit', code => process.exit(code ?? 1));
	for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => nsh.kill(signal));
}

// Both, because `localhost` is the IPv6 address for some browsers and proxies.
for (const host of [options.host, '::1']) {
	const server = http.createServer(answer);
	if (dev) server.on('upgrade', upgrade);
	server.on('error', error => {
		if (host === '::1' && error.code !== 'EADDRINUSE') return;
		console.error(`Port ${port} is not free on ${host}: ${error.message}`);
		process.exit(1);
	});
	server.listen(port, host, () => {
		if (host === '::1') return;
		console.log(`http://${open} (API: ${api.origin})`);
		const network = host === '0.0.0.0' ? Object.values(networkInterfaces()).flat() : [];
		for (const {address, family, internal} of network) if (family === 'IPv4' && !internal) console.log(`On the network: http://${address}:${port}`);
		if (host === '0.0.0.0') console.error('Warning: serving plain HTTP on all interfaces. Session cookies marked Secure will be dropped by browsers. Use a reverse proxy with TLS for non-loopback access.');
		if (dev) serveNsh();
	});
}
