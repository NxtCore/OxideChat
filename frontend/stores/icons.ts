import {window} from '../lib/browser';
import {useRuntimeConfig} from '../lib/nuxt';
import {defineStore} from '../lib/pinia';
import {reactive} from '../lib/vue';
import iconNames, {version as iconsVersion} from '../lib/lobehub';

export type ProviderIcon = {icon: string; type: 'svg' | 'png'};

/** Icons shown at once: the most common ones, and Cortecs, which LobeHub's set does not have. */
const INLINE: Record<string, string> = {
	openrouter:
		'<svg viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg" class="size-5" fill="currentColor" stroke="currentColor" aria-label="Logo"><g clip-path="url(#a)"><path d="M3 248.945c15 0 73-12.945 103-29.945s30-17 92-61c78.497-55.707 134-37.055 225-37.055" stroke-width="90"/><path d="m511 121.5-153.75 88.768V32.732z"/><path d="M0 249c15 0 73 12.945 103 29.945s30 17 92 61C273.497 395.652 329 377 420 377" stroke-width="90"/><path d="m508 376.445-153.75-88.767v177.535z"/></g><defs><clipPath id="a"><path fill="#fff" d="M0 0h512v512H0z"/></clipPath></defs></svg>',
	openai: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="260" preserveAspectRatio="xMidYMid" viewBox="0 0 256 260" class="size-5"><path fill="currentColor" d="M239.184 106.203a64.72 64.72 0 0 0-5.576-53.103C219.452 28.459 191 15.784 163.213 21.74A65.586 65.586 0 0 0 52.096 45.22a64.72 64.72 0 0 0-43.23 31.36c-14.31 24.602-11.061 55.634 8.033 76.74a64.67 64.67 0 0 0 5.525 53.102c14.174 24.65 42.644 37.324 70.446 31.36a64.72 64.72 0 0 0 48.754 21.744c28.481.025 53.714-18.361 62.414-45.481a64.77 64.77 0 0 0 43.229-31.36c14.137-24.558 10.875-55.423-8.083-76.483Zm-97.56 136.338a48.4 48.4 0 0 1-31.105-11.255l1.535-.87 51.67-29.825a8.6 8.6 0 0 0 4.247-7.367v-72.85l21.845 12.636c.218.111.37.32.409.563v60.367c-.056 26.818-21.783 48.545-48.601 48.601m-104.466-44.61a48.35 48.35 0 0 1-5.781-32.589l1.534.921 51.722 29.826a8.34 8.34 0 0 0 8.441 0l63.181-36.425v25.221a.87.87 0 0 1-.358.665l-52.335 30.184c-23.257 13.398-52.97 5.431-66.404-17.803M23.549 85.38a48.5 48.5 0 0 1 25.58-21.333v61.39a8.29 8.29 0 0 0 4.195 7.316l62.874 36.272-21.845 12.636a.82.82 0 0 1-.767 0L41.353 151.53c-23.211-13.454-31.171-43.144-17.804-66.405v.256Zm179.466 41.695-63.08-36.63L161.73 77.86a.82.82 0 0 1 .768 0l52.233 30.184a48.6 48.6 0 0 1-7.316 87.635v-61.391a8.54 8.54 0 0 0-4.4-7.213m21.742-32.69-1.535-.922-51.619-30.081a8.39 8.39 0 0 0-8.492 0L99.98 99.808V74.587a.72.72 0 0 1 .307-.665l52.233-30.133a48.652 48.652 0 0 1 72.236 50.391zM88.061 139.097l-21.845-12.585a.87.87 0 0 1-.41-.614V65.685a48.652 48.652 0 0 1 79.757-37.346l-1.535.87-51.67 29.825a8.6 8.6 0 0 0-4.246 7.367l-.051 72.697Zm11.868-25.58L128.067 97.3l28.188 16.218v32.434l-28.086 16.218-28.188-16.218-.052-32.434Z"/></svg>',
	anthropic:
		'<svg fill="currentColor" fill-rule="evenodd" height="1em" style="flex:none;line-height:1" viewBox="0 0 24 24" width="1em" xmlns="http://www.w3.org/2000/svg"><title>Anthropic</title><path d="M13.827 3.52h3.603L24 20h-3.603l-6.57-16.48zm-7.258 0h3.767L16.906 20h-3.674l-1.343-3.461H5.017l-1.344 3.46H0L6.57 3.522zm4.132 9.959L8.453 7.687 6.205 13.48H10.7z"></path></svg>',
	cortecs:
		'<svg viewBox="20 20 139 139" xmlns="http://www.w3.org/2000/svg" class="size-5" fill="currentColor" style="fill-rule:evenodd;clip-rule:evenodd;stroke-linejoin:round;stroke-miterlimit:2"><title>Cortecs</title><g transform="matrix(1,0,0,1,-362.752,-793.676)"><g transform="matrix(0.89017,0,0,0.89017,382.187,915.595)"><g transform="matrix(138.209,0,0,138.209,0,0)"><path d="M0.32,0.012C0.408,0.012 0.465,-0.018 0.512,-0.063C0.523,-0.072 0.529,-0.085 0.529,-0.101C0.529,-0.13 0.506,-0.154 0.477,-0.154C0.463,-0.154 0.451,-0.147 0.444,-0.141C0.411,-0.113 0.374,-0.094 0.326,-0.094C0.233,-0.094 0.168,-0.169 0.168,-0.263L0.168,-0.265C0.168,-0.357 0.233,-0.433 0.321,-0.433C0.369,-0.433 0.403,-0.414 0.434,-0.388C0.442,-0.382 0.455,-0.376 0.47,-0.376C0.501,-0.376 0.526,-0.4 0.526,-0.431C0.526,-0.451 0.515,-0.466 0.507,-0.473C0.462,-0.512 0.405,-0.539 0.322,-0.539C0.163,-0.539 0.047,-0.413 0.047,-0.263L0.047,-0.261C0.047,-0.111 0.163,0.012 0.32,0.012Z" fill="currentColor"/></g></g><g transform="matrix(0.89017,0,0,0.89017,441.487,915.595)"><g transform="matrix(138.209,0,0,138.209,0,0)"><path d="M0.327,0.012C0.49,0.012 0.61,-0.113 0.61,-0.263L0.61,-0.265C0.61,-0.416 0.491,-0.539 0.329,-0.539C0.167,-0.539 0.047,-0.414 0.047,-0.263L0.047,-0.261C0.047,-0.111 0.166,0.012 0.327,0.012ZM0.329,-0.094C0.235,-0.094 0.168,-0.171 0.168,-0.263L0.168,-0.265C0.168,-0.357 0.23,-0.433 0.327,-0.433C0.422,-0.433 0.489,-0.356 0.489,-0.263L0.489,-0.261C0.489,-0.17 0.427,-0.094 0.329,-0.094Z" fill="currentColor"/></g></g></g></svg>',
};

/** LobeHub's single-colour icons (MIT, © LobeHub), fetched as static SVGs the first time they are shown. */
const LOBEHUB = new Set<string>(iconNames);

/** Names that no rule below turns into an icon name. */
const ALIASES: Record<string, string> = {
	amazon: 'aws',
	chatgpt: 'openai',
	glm: 'zai',
	gpt: 'openai',
	granite: 'ibm',
	hermes: 'nousresearch',
	llama: 'meta',
	siliconflow: 'siliconcloud',
	watson: 'ibm',
	workers: 'cloudflare',
	xiaomi: 'xiaomimimo',
};

/** Providers that serve other vendors' models, whose icon follows the vendor in the model ID. */
const ROUTERS = new Set(['openrouter', 'cortecs', 'vercel']);

/** Vendors of model families, for routers whose model IDs name no vendor (`cortecs/claude-opus4-6`). */
const FAMILIES = new Map([
	['bge', 'baai'],
	['claude', 'anthropic'],
	['clef', 'cloudflare'],
	['codestral', 'mistral'],
	['command', 'cohere'],
	['devstral', 'mistral'],
	['diffusion', 'stability'],
	['ergo', 'aws'],
	['flux', 'bfl'],
	['gemini', 'google'],
	['gemma', 'google'],
	['grok', 'xai'],
	['hy', 'tencent'],
	['kimi', 'moonshot'],
	['magistral', 'mistral'],
	['ministral', 'mistral'],
	['mixtral', 'mistral'],
	['nemotron', 'nvidia'],
	['nova', 'aws'],
	['phi', 'microsoft'],
	['pixtral', 'mistral'],
	['pplx', 'perplexity'],
	['sonar', 'perplexity'],
	['vibevoice', 'microsoft'],
	['voxtral', 'mistral'],
	['whisper', 'openai'],
]);

const loaded = reactive<Record<string, string>>({});
const pending = new Set<string>();
const keys = new Map<string, string | null>();

const withoutAi = (name: string) => name.replace(/[\s._-]?ai$/, '');

/** The icon name for a provider, vendor or model family: exact, without separators, without a trailing "ai", or one of its words. */
export function iconName(raw: string): string | null {
	const name = raw.toLowerCase().trim().replace(/^~/, '');
	if (!name) return null;
	const joined = name.replace(/[\s._-]/g, '');
	const words = name.split(/[\s._-]+/).filter(Boolean);
	for (const candidate of [name, joined, withoutAi(name), withoutAi(joined), ...words, ...words.map(withoutAi)]) {
		const key = ALIASES[candidate] ?? candidate;
		if (key && (key in INLINE || LOBEHUB.has(key))) return key;
	}
	return null;
}

/** The vendor's icon name for a model name without a vendor: a known family in it, else its first word (`qwen3-32b`, `gpt-oss-20b`). */
function familyIconName(model: string): string | null {
	const words = model
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.map(word => /^[a-z]+/.exec(word)?.[0] ?? '')
		.filter(Boolean);
	const family = words.find(word => FAMILIES.has(word));
	return family ? FAMILIES.get(family)! : iconName(words[0] ?? '');
}

/**
 * The icon name for a provider's model: a router's vendor from the model ID (`openrouter/liquid/d1.2` or `liquid/d1.2`), or
 * the model's family when the ID names no vendor, else the provider's own.
 */
export function providerIconName(provider: string, modelId?: string): string | null {
	const cacheKey = `${provider}|${modelId ?? ''}`;
	const cached = keys.get(cacheKey);
	if (cached !== undefined) return cached;
	const own = iconName(provider);
	const segments = modelId?.split('/') ?? [];
	let key = own;
	if (own && ROUTERS.has(own) && segments.length > 0) {
		const vendor = segments.length > 1 ? iconName(segments[segments.length - 2]) : own;
		key = (vendor === own ? familyIconName(segments[segments.length - 1]) : vendor) ?? own;
	}
	keys.set(cacheKey, key);
	return key;
}

function providerIconUrl(key: string): string {
	let base = '/';
	try {
		base = useRuntimeConfig().app.baseURL || '/';
	} catch {}
	const prefix = base.endsWith('/') ? base : `${base}/`;
	return `${prefix}icons/providers/${key}.svg?v=${encodeURIComponent(iconsVersion)}`;
}

function load(key: string) {
	if (!LOBEHUB.has(key) || pending.has(key) || typeof window === 'undefined') return;
	pending.add(key);
	fetch(providerIconUrl(key))
		.then(res => {
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			return res.text();
		})
		.then(svg => {
			loaded[key] = svg;
		})
		.catch(() => pending.delete(key));
}

export const useIconsStore = defineStore('icons', {
	getters: {
		/** The provider's or its model's vendor icon; one not loaded yet is null until it arrives. */
		getProviderIcon: () => {
			return (providerName: string | undefined, modelId?: string): ProviderIcon | null => {
				const key = providerName ? providerIconName(providerName, modelId) : null;
				if (!key) return null;
				const svg = INLINE[key] ?? loaded[key];
				if (svg) return {icon: svg, type: 'svg'};
				load(key);
				return null;
			};
		},
	},
});
