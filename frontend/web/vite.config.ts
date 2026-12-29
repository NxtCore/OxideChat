// The web app: the same pages as the NSH apps, compiled with SolidJS. `API` is the server, http://127.0.0.1:3000 by default.
import {cpSync} from 'node:fs';
import {resolve} from 'node:path';
import tailwind from '@tailwindcss/vite';
import {defineConfig, type Plugin, type ProxyOptions} from 'vite';
import solid from 'vite-plugin-solid';

const at = (path: string) => resolve(import.meta.dirname, path);
const ICONS = at('../../legacy/node_modules/@lobehub/icons-static-svg/icons');

/** Files that exist for NSH only, and what the browser has in their place. */
const REPLACED = new Map([
	[at('../lib/image-export.ts'), at('../lib/image-export.web.ts')],
	[at('../lib/dom.ts'), at('replaced/dom.ts')],
	[at('../lib/page.ts'), at('replaced/page.ts')],
	[at('../lib/page-parts.ts'), at('replaced/page-parts.ts')],
	[at('../lib/utils.ts'), at('replaced/utils.ts')],
	[at('../ui/markup.tsx'), at('replaced/markup.tsx')],
]);

const replaceFiles: Plugin = {
	name: 'replace-nsh-files',
	enforce: 'pre',
	async resolveId(id, importer) {
		if (!importer || !id.startsWith('.')) return null;
		const found = await this.resolve(id, importer, {skipSelf: true});
		return (found && REPLACED.get(resolve(found.id))) ?? null;
	},
};

let outDir = '';
const providerIcons: Plugin = {
	name: 'provider-icons',
	configResolved: config => void (outDir = resolve(config.root, config.build.outDir)),
	configureServer: server =>
		void server.middlewares.use((request, _response, next) => {
			const name = /^\/icons\/providers\/([a-z0-9]+\.svg)(?:\?.*)?$/i.exec(request.url ?? '')?.[1];
			if (name) request.url = `/@fs/${resolve(ICONS, name).replaceAll('\\', '/')}?import=false`;
			next();
		}),
	closeBundle: () => cpSync(ICONS, resolve(outDir, 'icons/providers'), {recursive: true}),
};

const api: ProxyOptions = {
	target: process.env.API ?? 'http://127.0.0.1:3000',
	changeOrigin: true,
};
const proxy = Object.fromEntries(['/api', '/openai', '/anthropic', '/health'].map(path => [path, api]));
const port = Number(process.env.PORT ?? 5174);

export default defineConfig({
	root: import.meta.dirname,
	tsconfig: at('../tsconfig.solid.json'),
	publicDir: at('../../legacy/public'),
	define: {'import.meta.env.E2E_WEB': JSON.stringify(process.env.E2E_WEB ?? '')},
	build: {target: 'es2024', outDir: at('../.output/web'), emptyOutDir: true},
	server: {
		port,
		strictPort: true,
		allowedHosts: ['.local'],
		proxy,
		fs: {
			allow: [at('..'), at('../../legacy')],
			deny: [
				'**/.git/**',
				'**/.svn/**',
				'**/.hg/**',
				'**/CVS/**',
				'**/.DS_Store',
				'**/.npmrc',
				'**/.yarnrc.yml',
				'**/.env',
				'**/.env.*',
				'**/*.{crt,pem,key,p12,pfx,jks,keystore,mobileprovision,cer,der,secret}',
				'**/keys/**',
				'**/nsh.json',
			],
		},
	},
	preview: {host: process.env.HOST, port, strictPort: true, allowedHosts: ['.local'], proxy},
	plugins: [replaceFiles, providerIcons, tailwind(), solid({solid: {moduleName: 'web-runtime', builtIns: ['If', 'Each']} as any})],
	resolve: {
		alias: [
			{find: /^nsh$/, replacement: at('nsh.tsx')},
			{find: /^nsh\/base$/, replacement: at('base.tsx')},
			{find: /^(nsh\/.*|crypto|fs\/promises)$/, replacement: at('native.ts')},
			{find: /^web-runtime$/, replacement: at('runtime.ts')},
		],
	},
});
