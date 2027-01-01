import {Clipboard, Text, UrlScheme, batch, computed as memo, context, effect, cleanup, signal, untracked} from 'nsh';
import type {JSX} from 'nsh';
import {Link} from 'nsh/base';
import {routes} from '../routes';
import {BackHandler} from 'nsh/mobile';
import {document, native, window} from './browser';
import {office} from './office';
import {attributes} from './page-parts';
import {toast} from './toast';
import {computed, reactive, ref, shallowRef, toValue, type Ref} from './vue';
import {cx} from './utils';
import {useTrigger} from '../ui/trigger';

type Query = Record<string, any>;
export type RouteLocationRaw = string | {path?: string; query?: Query; hash?: string};
interface Location {
	path: string;
	fullPath: string;
	query: Query;
	hash: string;
	params: Record<string, string>;
	meta: Record<string, any>;
	name: string;
}
interface Matched {
	key: string;
	component: (props: any) => JSX.Element;
	meta: Record<string, any>;
}

const origin = () => (native ? window.location.origin : new URL(UrlScheme.url() ?? 'http://localhost/').origin);

const pages = routes.map(route => {
	const names: string[] = [];
	const pattern = new RegExp(`^${route.path.replace(/\/:(\w+)/g, (_, name) => (names.push(name), '/([^/]+)'))}/?$`);
	return {...route, names, pattern};
});

const NOT_FOUND = {path: '', file: 'not-found', load: () => import('../pages/not-found'), names: [] as string[], pattern: /^$/};

function resolve(to: RouteLocationRaw): {location: Location; pages: typeof pages} {
	const from = route.path || '/';
	let url: URL;
	if (typeof to === 'string') url = new URL(to, `${origin()}${from}`);
	else {
		url = new URL(to.path ?? from, origin());
		for (const [key, value] of Object.entries(to.query ?? {})) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
		url.hash = to.hash ?? '';
	}
	const path = url.pathname;
	const matches = pages.filter(page => page.pattern.test(path));
	const match = matches.sort((a, b) => a.names.length - b.names.length)[0];
	let params: Record<string, string> | undefined;
	if (match) {
		const values = match.pattern.exec(path)!;
		try {
			params = Object.fromEntries(match.names.map((name, i) => [name, decodeURIComponent(values[i + 1])]));
		} catch (error) {
			if (!(error instanceof URIError)) throw error;
		}
	}
	const leaf = params && match;
	const parents = leaf ? pages.filter(page => page !== leaf && page.file !== 'index' && leaf.file.startsWith(`${page.file}/`)) : [];
	const query: Query = {};
	for (const [key, value] of url.searchParams) query[key] = key in query ? [query[key], value].flat() : value;
	return {
		location: {path, fullPath: path + url.search + url.hash, query, hash: url.hash, params: params ?? {}, meta: {}, name: (leaf ?? NOT_FOUND).file},
		pages: leaf ? [...parents, leaf] : [NOT_FOUND],
	};
}

const route: Location = reactive({path: '', fullPath: '', query: {}, hash: '', params: {}, meta: {}, name: ''});
const matched = signal<Matched[]>([]);
const shownLayout = signal<{name: string; layout: any}[]>([]);
/** The pages behind the one shown, where no browser keeps them. */
const visited: string[] = [];
/** Office.js removes the browser's history, and the native apps have none. */
const inMemory = () => native || Boolean(office());
/** The pages the Office pane shows itself. */
const IN_OFFICE = new Set(['index', 'chats/[id]']);
const guards = new Set<(to: Location, from: Location) => any>();
let navigation = 0;
export const routeLoadFailed = signal(false);

/** The layout a page probably has, so that it loads next to the page and not after it. */
const expectedLayout = (path: string) => ['developer', 'settings', 'share'].find(name => path.startsWith(`/${name}`)) ?? 'default';

/** The page's modules and its layout. After an update of the server an open tab asks for files that are gone: the browser then loads the page anew. */
async function load({location, pages}: ReturnType<typeof resolve>, id: number) {
	try {
		void layouts[expectedLayout(location.path)]().catch(() => {});
		const modules: any[] = await Promise.all(pages.map(page => page.load()));
		location.meta = Object.assign({}, ...modules.map(module => module.meta));
		if (location.name === NOT_FOUND.file && location.path.startsWith('/share/')) location.meta.layout = 'share';
		const name = String(location.meta.layout ?? 'default');
		return {modules, name, layout: (await layouts[name]?.())?.default};
	} catch (error) {
		if (id !== navigation) return null;
		if (native) throw error;
		if (!route.path) {
			routeLoadFailed.set(true);
			return null;
		}
		console.error('The page did not load:', error);
		window.location.assign(location.fullPath);
		return null;
	}
}

function pageKey(key: Matched['meta']['key'], location: Location, file: string, leaf: boolean): string {
	if (typeof key === 'function') return key(location);
	return key ?? (leaf ? `${file}:${JSON.stringify(location.params)}` : file);
}

/** Opens a page that is not part of the app here: the Office pages have an entry of their own, and the Office pane leaves all but the chat to the browser. It has its own sign-in, too. */
function openElsewhere({path, fullPath, name}: Location): boolean {
	const pane = office();
	if (pane) {
		if (IN_OFFICE.has(name)) return false;
		if (!path.startsWith('/auth/')) pane.openPage(origin() + fullPath);
		return true;
	}
	if (native || !path.startsWith('/office/')) return false;
	window.location.assign(fullPath);
	return true;
}

async function go(to: RouteLocationRaw, history: 'push' | 'replace' | 'none'): Promise<void> {
	const next = resolve(to);
	if (openElsewhere(next.location)) return;
	const id = ++navigation;
	const current = untracked(matched).at(-1);
	const samePage = current && route.name === next.location.name && current.key === pageKey(current.meta.key, next.location, next.location.name, true);
	if (!samePage) {
		for (const guard of [...guards]) {
			const allowed = await guard(next.location, route);
			if (id !== navigation) return;
			if (allowed === false) {
				if (history === 'none' && !inMemory()) UrlScheme.setUrl(origin() + route.fullPath, {history: 'push'});
				return;
			}
		}
	}
	const loaded = await load(next, id);
	if (!loaded || id !== navigation) return;
	const {modules, name, layout} = loaded;
	if (next.location.meta.redirect) return go(next.location.meta.redirect, 'replace');
	if (history !== 'none' && route.fullPath !== next.location.fullPath) {
		if (!inMemory()) UrlScheme.setUrl(origin() + next.location.fullPath, {history});
		else if (history === 'push') visited.push(route.fullPath);
	}
	batch(() => {
		routeLoadFailed.set(false);
		if (layout && untracked(shownLayout)[0]?.name !== name) shownLayout.set([{name, layout}]);
		Object.assign(route, next.location);
		matched.set(
			modules.map((module, i) => ({
				key: pageKey(module.meta?.key, next.location, next.pages[i].file, i === modules.length - 1),
				component: module.default,
				meta: module.meta ?? {},
			}))
		);
	});
	setTimeout(() => callHook('page:finish'));
}

UrlScheme.on('change', ({url}) => void go(url, 'none'));

function goBack(): boolean {
	const to = visited[visited.length - 1];
	if (!to) return false;
	void go(to, 'none').then(() => {
		if (route.fullPath === to) visited.pop();
	});
	return true;
}
if (native) BackHandler.on('press', goBack);

/** `oxidechat:///settings/users` opens a page of the app, as its address does on the web. */
UrlScheme.on('open', ({url}) => {
	const {pathname, search, hash} = new URL(url);
	if (pathname.startsWith('/') && !pathname.startsWith('//')) void go(pathname + search + hash, 'push');
});

const router = {
	push: (to: RouteLocationRaw) => go(to, 'push'),
	replace: (to: RouteLocationRaw) => go(to, 'replace'),
	back: () => (inMemory() ? goBack() : window.history.back()),
	resolve(to: RouteLocationRaw) {
		const {location} = resolve(to);
		return {...location, href: location.fullPath};
	},
	get currentRoute() {
		return {value: route};
	},
};

export const startRouter = () => go(inMemory() ? '/' : (UrlScheme.url() ?? '/'), 'replace');
export const useRoute = (): any => route;
export const useRouter = (): any => router;

export function navigateTo(to: RouteLocationRaw, options: {replace?: boolean; external?: boolean} = {}): any {
	if (options.external) return void (window.location.href = to);
	return go(to, options.replace ? 'replace' : 'push');
}

export function onBeforeRouteLeave(guard: (to: Location, from: Location) => any) {
	guards.add(guard);
	cleanup(() => void guards.delete(guard));
}

const Depth = context(0);

export function NuxtPage(): JSX.Element {
	const depth = Depth();
	const entry = memo(() => {
		const page = matched()[depth];
		return page ? [page] : [];
	});
	return (
		<Depth.Provider value={depth + 1}>
			<Each of={entry()} key={page => page.key}>
				{page => {
					const Page = untracked(page).component;
					return <Page />;
				}}
			</Each>
		</Depth.Provider>
	);
}

const layouts: Record<string, () => Promise<any>> = {
	default: () => import('../layouts/default'),
	developer: () => import('../layouts/developer'),
	settings: () => import('../layouts/settings'),
	share: () => import('../layouts/share'),
};

export function NuxtLayout(props: {children?: any}): JSX.Element {
	return (
		<Each of={shownLayout()} key={item => item.name}>
			{item => {
				const Layout = untracked(item).layout;
				return <Layout>{props.children}</Layout>;
			}}
		</Each>
	);
}

export function NuxtLink(props: any): JSX.Element {
	const trigger = useTrigger();
	const target = () => props.to ?? props.href ?? '';
	const external = () => props.external || props.target === '_blank' || /^[a-z]+:/i.test(String(target()));
	const href = () => (external() || typeof target() === 'string' ? target() : router.resolve(target()).href);
	const open = () => {
		props.onClick?.({preventDefault() {}, stopPropagation() {}});
		trigger?.press?.();
		if (external()) window.open(href(), props.target ?? '_self', 'noopener');
		else void router.push(target());
	};
	if (untracked(() => props.inline !== undefined)) {
		return (
			<Text role='link' class={cx(props.class)} testID={props.testID} accessibilityLabel={props.accessibilityLabel} onPress={open}>
				{props.children}
			</Text>
		);
	}
	return (
		<Link
			{...attributes(props)}
			href={href()}
			disabled={props.disabled}
			class={cx('shrink min-w-auto border-border', trigger?.class?.(), props.class)}
			style={props.style}
			testID={props.testID ?? trigger?.testID}
			accessibilityLabel={props.accessibilityLabel}
			current={props['aria-current'] ? true : undefined}
			tooltip={trigger?.tooltip?.()}
			ref={(node: any) => {
				trigger?.ref?.(node);
				props.ref?.(node);
			}}
			onOpen={open}
			onFocusIn={props.onFocus}
			onMouseEnter={props.onMouseenter}
			onMouseLeave={props.onMouseleave}
		>
			{props.children}
		</Link>
	);
}

export class FetchError extends Error {
	status?: number;
	statusCode?: number;
	statusText?: string;
	data?: any;
	response?: Response;
}

interface FetchHooks {
	onRequest?: (context: any) => any;
	onRequestError?: (context: any) => any;
	onResponse?: (context: any) => any;
	onResponseError?: (context: any) => any;
}
type FetchOptions = Omit<RequestInit, 'body'> &
	FetchHooks & {baseURL?: string; query?: Query; params?: Query; body?: any; responseType?: 'json' | 'text' | 'blob' | 'arrayBuffer' | 'stream'};

const STARTUP_REQUEST = /^\/api\/v1\/(base|health|users\/@me|i18n\/[^?]+|models|workspaces|chats(?:\/[^/?]+)?|presets)(\?|$)/;

async function request(path: string, options: FetchOptions): Promise<any> {
	if (!native || options.signal || (options.method ?? 'GET').toUpperCase() !== 'GET' || !STARTUP_REQUEST.test(path)) {
		return sendRequest(path, options);
	}
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 30_000);
	try {
		return await sendRequest(path, {...options, signal: controller.signal});
	} finally {
		clearTimeout(timeout);
	}
}

async function sendRequest(path: string, options: FetchOptions): Promise<any> {
	const {baseURL, query, params, body, responseType, onRequest, onRequestError, onResponse, onResponseError, ...init} = options;
	const url = new URL(path, baseURL || origin());
	for (const [key, value] of Object.entries({...params, ...query})) {
		for (const item of [value].flat()) if (item !== undefined && item !== null) url.searchParams.append(key, String(item));
	}
	const headers = new Headers(init.headers);
	const plain = body !== undefined && body !== null && (Array.isArray(body) || Object.prototype.toString.call(body) === '[object Object]');
	if (plain && !headers.has('content-type')) headers.set('content-type', 'application/json');
	if (!headers.has('accept')) headers.set('accept', 'application/json');
	headers.delete('cookie');
	const context: any = {request: path, options: {...options, headers}};
	await onRequest?.(context);
	let response: Response;
	try {
		response = await fetch(url.toString(), {...init, method: init.method?.toUpperCase(), headers, body: plain ? JSON.stringify(body) : body});
	} catch (cause: any) {
		await onRequestError?.({...context, error: cause});
		if (cause?.name === 'AbortError') throw cause;
		throw new FetchError(`[${init.method ?? 'GET'}] "${path}": <no response> ${cause?.message ?? cause}`);
	}
	context.response = response;
	let data: any;
	if (responseType === 'stream') data = response.body;
	else if (responseType === 'blob') data = await response.blob();
	else if (responseType === 'arrayBuffer') data = await response.arrayBuffer();
	else {
		const text = await response.text();
		data = text;
		if (responseType !== 'text' && text) {
			try {
				data = JSON.parse(text);
			} catch {}
		} else if (!text) data = undefined;
	}
	await onResponse?.({...context, response: Object.assign(response, {_data: data})});
	if (response.ok) return data;
	await onResponseError?.(context);
	throw Object.assign(new FetchError(`[${init.method ?? 'GET'}] "${path}": ${response.status} ${response.statusText}`), {
		status: response.status,
		statusCode: response.status,
		statusText: response.statusText,
		data,
		response,
	});
}

type Fetch = <T = any>(path: string, options?: FetchOptions) => Promise<T>;

export const $fetch: Fetch & {create: (defaults: FetchOptions) => Fetch} = Object.assign((path: string, options: FetchOptions = {}) => request(path, options), {
	create:
		(defaults: FetchOptions) =>
		(path: string, options: FetchOptions = {}) =>
			request(path, {...defaults, ...options, headers: {...(defaults.headers as any), ...(options.headers as any)}}),
});

const once = new Map<string, (() => void)[]>();
export const nuxtApp: Record<string, any> = {
	$toast: toast,
	hooks: {hookOnce: (name: string, fn: () => void) => void once.set(name, [...(once.get(name) ?? []), fn])},
};
function callHook(name: string) {
	const waiting = once.get(name) ?? [];
	once.delete(name);
	waiting.forEach(fn => fn());
}
export const useNuxtApp = () => nuxtApp as typeof nuxtApp & {$customFetch: Fetch};
export const defineNuxtPlugin = (setup: any) => () => {
	const result = setup(nuxtApp);
	for (const [name, value] of Object.entries(result?.provide ?? {})) nuxtApp[`$${name}`] = value;
};
export const useRuntimeConfig = (): any => ({baseURL: '', public: {baseURL: ''}});

const states = new Map<string, Ref<any>>();

export function useState<T>(key: string, init?: () => T): Ref<T> {
	if (!states.has(key)) states.set(key, ref(init?.()) as Ref<any>);
	return states.get(key)!;
}

export function clearNuxtState(key: string) {
	const state = states.get(key);
	if (state) state.value = undefined;
}

const heads = shallowRef<any[]>([]);

export function useHead(head: any) {
	heads.value = [...heads.value, head];
	cleanup(() => void (heads.value = heads.value.filter(item => item !== head)));
}

export function startHead() {
	const title = computed(() => {
		const template = heads.value.findLast(head => head.titleTemplate)?.titleTemplate;
		const text = toValue(heads.value.findLast(head => head.title && toValue(head.title))?.title) as string;
		return template ? template(text) : text;
	});
	effect(() => void (document.title = title.value ?? 'OxideChat'));
	effect(() => {
		const lang = toValue(heads.value.findLast(head => head.htmlAttrs?.lang)?.htmlAttrs.lang);
		if (lang) document.documentElement.setAttribute('lang', String(lang));
	});
	effect(() => {
		const icon = heads.value.flatMap(head => toValue(head.link) ?? []).findLast((link: any) => link.rel === 'icon');
		if (!icon) return;
		let link = document.querySelector('link[rel=icon]');
		if (!link) document.head.appendChild((link = Object.assign(document.createElement('link'), {rel: 'icon'})));
		link.setAttribute('href', icon.href);
	});
}

export const copyText = (text: string) => Clipboard.writeText(text);
