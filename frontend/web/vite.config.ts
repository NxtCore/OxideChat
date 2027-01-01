import {copyFileSync, cpSync, readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import tailwind from '@tailwindcss/vite';
import {defineConfig, type Connect, type Plugin, type ProxyOptions} from 'vite';
import solid from 'vite-plugin-solid';
import {npmPackages, packagesOfFiles, webNotices} from '../../scripts/third-party-licenses';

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

/** A policy from `nginx.conf`, which only the Docker image runs. */
const policy = (name: string) => new RegExp(`set \\$${name} "(.+)";`).exec(readFileSync(at('nginx.conf'), 'utf8'))![1]!;

const isCodePreview = (url = '') => url.split('?')[0] === '/code-preview.html';

function builtPolicy(url = ''): string {
	if (isCodePreview(url)) return policy('preview_csp');
	if (url.startsWith('/office/pane.html')) return `${policy('office_csp')}; frame-ancestors ${policy('office_ancestors')}`;
	if (url.startsWith('/office/')) return `${policy('office_csp')}; frame-ancestors 'none'`;
	return policy('web_csp');
}

/** A built app gets the policies of the Docker image, so that the e2e tests notice what they block. */
const builtHeaders: Connect.NextHandleFunction = (request, response, next) => {
	response.setHeader('Content-Security-Policy', builtPolicy(request.url));
	next();
};

const codePreview: Plugin = {
	name: 'code-preview',
	configureServer: server =>
		void server.middlewares.use((request, response, next) => {
			if (!isCodePreview(request.url)) return next();
			response.setHeader('Content-Type', 'text/html');
			response.setHeader('Content-Security-Policy', policy('preview_csp'));
			response.end(readFileSync(at('code-preview.html')));
		}),
	configurePreviewServer: server => void server.middlewares.use(builtHeaders),
	closeBundle: () => copyFileSync(at('code-preview.html'), resolve(outDir, 'code-preview.html')),
};

const officeIcons: Plugin = {
	name: 'office-icons',
	closeBundle: () => cpSync(at('office/icons'), resolve(outDir, 'office/icons'), {recursive: true}),
};

/** Packages whose files reach the app through CSS or as copies, which the module graph does not show. */
const COPIED = ['@fontsource-variable/outfit', '@lobehub/icons-static-svg', '@tailwindcss/typography', 'tailwindcss', 'tw-animate-css'];

/** `/licenses.txt`: the bundled packages, and those of the interface that installed apps download from the same server. */
let bundled: string[] = [];
const licenses: Plugin = {
	name: 'licenses',
	generateBundle() {
		bundled = packagesOfFiles([...this.getModuleIds()].map(id => id.replaceAll('\\', '/')));
	},
	closeBundle() {
		const copied = COPIED.map(name => at(`../../legacy/node_modules/${name}`));
		writeFileSync(resolve(outDir, 'licenses.txt'), webNotices(npmPackages([at('..'), ...copied, ...bundled], [at('..')])));
	},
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
	build: {
		target: 'es2024',
		outDir: at('../.output/web'),
		emptyOutDir: true,
		rolldownOptions: {input: [at('index.html'), at('office/pane.html'), at('office/sign-in.html')]},
	},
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
	plugins: [replaceFiles, providerIcons, codePreview, officeIcons, licenses, tailwind(), solid({solid: {moduleName: 'web-runtime', builtIns: ['If', 'Each']} as any})],
	resolve: {
		alias: [
			{find: /^nsh$/, replacement: at('nsh.tsx')},
			{find: /^nsh\/base$/, replacement: at('base.tsx')},
			{find: /^(nsh\/.*|crypto|fs\/promises)$/, replacement: at('native.ts')},
			{find: /^web-runtime$/, replacement: at('runtime.ts')},
		],
	},
});
