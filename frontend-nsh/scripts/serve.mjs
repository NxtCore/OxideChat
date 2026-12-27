// Serves the packaged app with the web app's public files and forwards the API, as nginx.conf does.
// PORT (3200) and API (http://127.0.0.1:3000) can be set in the environment.
import {createReadStream, existsSync, readFileSync, statSync} from 'node:fs';
import http from 'node:http';
import {extname, join, normalize} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = join(fileURLToPath(import.meta.url), '../..');
const icons = join(here, '../frontend/node_modules/@lobehub/icons-static-svg/icons');
const roots = [join(here, '.nsh/out/OxideChat'), join(here, '../frontend/public')];
const api = new URL(process.env.API ?? 'http://127.0.0.1:3000');
const port = Number(process.env.PORT ?? 3200);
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

http.createServer((req, res) => {
	const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
	if (/^\/(api|openai|anthropic)\/|^\/health$/.test(path)) {
		const upstream = http.request(
			{host: api.hostname, port: api.port, method: req.method, path: req.url, headers: {...req.headers, 'x-forwarded-for': req.socket.remoteAddress ?? ''}},
			reply => {
				res.writeHead(reply.statusCode ?? 502, reply.headers);
				reply.pipe(res);
			}
		);
		upstream.on('error', error => {
			if (!res.headersSent) res.writeHead(502, {'content-type': 'text/plain'});
			res.end(`proxy error: ${error.message}`);
		});
		res.on('close', () => upstream.destroy());
		return req.pipe(upstream);
	}
	const file = path.startsWith('/icons/providers/') ? join(icons, path.slice('/icons/providers/'.length)) : roots.map(root => join(root, path)).find(isFile);
	if (file && isFile(file)) {
		const hashed = /\.[0-9a-f]{10}\./.test(file);
		res.writeHead(200, {
			'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
			'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
		});
		return createReadStream(file).pipe(res);
	}
	if (extname(path) && !(req.headers.accept ?? '').includes('text/html')) return res.writeHead(404).end();
	res.writeHead(200, {'content-type': TYPES['.html'], 'cache-control': 'no-cache'});
	res.end(readFileSync(join(roots[0], 'index.html')));
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port} -> ${api.origin}`));
