// https://nuxt.com/docs/api/configuration/nuxt-config
import {createHash} from 'node:crypto';
import {copyFileSync, mkdirSync, readdirSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import type {Plugin} from 'vite';

const LOBEHUB_ICONS_DIR = resolve(__dirname, 'node_modules/@lobehub/icons-static-svg/icons');
const LOBEHUB_ICONS_PACKAGE = resolve(__dirname, 'node_modules/@lobehub/icons-static-svg/package.json');
const LOBEHUB_ICONS_VERSION: string = JSON.parse(readFileSync(LOBEHUB_ICONS_PACKAGE, 'utf8')).version;
const VIRTUAL_LOBEHUB_ID = 'virtual:lobehub-icon-names';
const RESOLVED_VIRTUAL_LOBEHUB_ID = `\0${VIRTUAL_LOBEHUB_ID}`;

function listLobehubIconNames(): string[] {
	return readdirSync(LOBEHUB_ICONS_DIR)
		.filter(file => file.endsWith('.svg') && !file.includes('-'))
		.map(file => file.slice(0, -'.svg'.length))
		.sort();
}

function lobehubIconsPlugin(): Plugin {
	const names = listLobehubIconNames();
	const nameSet = new Set(names);

	return {
		name: 'lobehub-static-icons',
		resolveId(id) {
			if (id === VIRTUAL_LOBEHUB_ID) return RESOLVED_VIRTUAL_LOBEHUB_ID;
		},
		load(id) {
			if (id === RESOLVED_VIRTUAL_LOBEHUB_ID) {
				return `export default ${JSON.stringify(names)};\nexport const version = ${JSON.stringify(LOBEHUB_ICONS_VERSION)};`;
			}
		},
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const urlPath = req.url?.split('?')[0] ?? '';
				const match = urlPath.match(/\/icons\/providers\/([a-z0-9]+)\.svg$/i);
				if (!match || !nameSet.has(match[1])) return next();
				res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
				res.setHeader('Cache-Control', 'public, max-age=3600');
				res.end(readFileSync(join(LOBEHUB_ICONS_DIR, `${match[1]}.svg`)));
			});
		},
	};
}

/** Lazy chunks name the stylesheets they preload, but Vite leaves those names out of the chunk hash, so a CSS-only change would keep the URL and caches would go on loading the old stylesheet. */
function hashChunksWithCssPlugin(): Plugin {
	const styles = new Map<string, string>();
	return {
		name: 'hash-chunks-with-css',
		transform(code, id) {
			if (/\.css($|\?)|[?&]type=style/.test(id)) styles.set(id.replace(__dirname, ''), code);
		},
		augmentChunkHash: () => createHash('sha256').update(JSON.stringify([...styles].sort())).digest('hex'),
	};
}

export default defineNuxtConfig({
	compatibilityDate: '2025-12-26',
	devtools: {enabled: true},
	app: {
		head: {
			title: 'OxideChat',
			htmlAttrs: {
				lang: 'en',
			},
		},
	},
	modules: ['@pinia/nuxt', 'shadcn-nuxt', 'vue-sonner/nuxt'],
	plugins: ['plugins/fetch.ts'],
	imports: {dirs: ['composables/api']},
	routeRules: {
		'/icons/providers/**': {
			headers: {'cache-control': 'public, max-age=31536000, immutable'},
		},
	},
	runtimeConfig: {
		baseURL: '',
		public: {baseURL: ''},
	},
	vite: {
		server: {
			allowedHosts: ['.local'],
		},
		plugins: [tailwindcss(), lobehubIconsPlugin(), hashChunksWithCssPlugin()],
	},
	hooks: {
		'nitro:build:public-assets'(nitro) {
			const destDir = join(nitro.options.output.publicDir, 'icons', 'providers');
			mkdirSync(destDir, {recursive: true});
			for (const name of listLobehubIconNames()) {
				copyFileSync(join(LOBEHUB_ICONS_DIR, `${name}.svg`), join(destDir, `${name}.svg`));
			}
		},
	},
	vueSonner: {
		css: true,
	},
	shadcn: {
		prefix: 'shad',
		componentDir: 'components/ui',
	},
	css: ['./assets/css/tailwind.css', 'vue-sonner/style.css'],
});
