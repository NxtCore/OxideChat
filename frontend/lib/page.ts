// What the ported code finds in a browser's page, for NSH's native targets: a document, storage,
// cookies, media queries, global keys and the address of the server.
import {effect, keymap, lifecycle, OffscreenCanvas, openUrl, Path2D, Picker, platform, locale, reduceMotion, Storage, untracked, windowSize, Clipboard} from 'nsh';
import {FileDialog, isAvailable, windows} from 'nsh/desktop';
import {AlertDialog} from 'nsh/base';
import {shellInfo} from 'nsh/updater';
import {writeFile} from 'fs/promises';
import DOMPurify from 'dompurify';
import {DOMParser} from 'linkedom';
import fallback from '../server.json';
import {cookieJar, matchesMedia, openDocument} from './native-dom';
import {systemScheme} from './scheme';
import {connection, onLeave} from './shell';
import {appText} from './app-text';
import {localAccess} from './local-access';
import {registerCredentialClear, registerStorageFlush} from './browser';
import {createHostTransport} from './host-transport';
import {openHostStorage, prefixStorage, type SyncStorage} from './host-storage';

const host: any = globalThis;
const KEYS = ['mod+k', 'mod+/', 'mod+b', 'mod+s', 'mod+shift+o', 'escape'];
const TYPING_KEYS = ['/', 'shift+/'];

const media = (query: string) => matchesMedia(query, {width: windowSize().width, scheme: systemScheme(), reducedMotion: reduceMotion(), mouse: platform.desktop});

function matchMedia(query: string) {
	return {
		get matches() {
			return untracked(() => media(query));
		},
		addEventListener(_: string, listener: (event: any) => void) {
			let before = this.matches;
			effect(() => {
				const matches = media(query);
				if (matches !== before) untracked(() => listener({matches}));
				before = matches;
			});
		},
		removeEventListener() {},
	};
}

/** `localStorage` in memory, written through to NSH's storage, apart for every server. */
async function openStorage(server: string): Promise<SyncStorage> {
	const prefix = `${server}|`;
	const values = new Map<string, string>();
	for (const key of await Storage.keys()) if (key.startsWith(prefix)) values.set(key.slice(prefix.length), (await Storage.getItem(key)) ?? '');
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem(key: string, value: string) {
			values.set(key, String(value));
			Storage.setItem(prefix + key, String(value)).catch(error => console.warn('Not stored:', error));
		},
		removeItem(key: string) {
			values.delete(key);
			Storage.removeItem(prefix + key);
		},
		keys: () => [...values.keys()],
	};
}

// shortcut: a phone cannot save a file the app made (a blob URL), add nsh-extra's Share module when it must.
async function save(name: string, url: string) {
	if (!platform.desktop) return openUrl(url);
	const file = fetch(url).then(response => response.arrayBuffer());
	const path = await FileDialog.saveFile({fileName: name});
	if (path) await writeFile(path, new Uint8Array(await file));
}

async function pick(input: any) {
	const files = await Picker.pickFiles({multiple: !!input.multiple});
	if (!files.length) return;
	Object.defineProperty(input, 'files', {value: files.map(item => item.file).filter(Boolean), configurable: true});
	input.dispatchEvent(new input.ownerDocument.defaultView.Event('change'));
}

async function askForLocalAccess(origin: string): Promise<boolean> {
	const {action} = await AlertDialog.show({
		title: appText('local_title', {origin}),
		description: appText('local_description'),
		actions: [
			{id: 'deny', label: appText('local_deny'), role: 'cancel'},
			{id: 'allow', label: appText('local_allow')},
		],
	});
	return action === 'allow';
}

export async function openPage(): Promise<any> {
	const dom = openDocument();
	const {document} = dom;
	const installed = shellInfo().packages;
	const connected = await connection();
	const server = {url: connected?.server ?? fallback.url};
	for (const key of await Storage.keys()) if (key.endsWith('|cookies')) await Storage.removeItem(key);
	const hostStorage = installed ? openHostStorage(() => connection()?.server === server.url) : null;
	const storage = hostStorage ? prefixStorage(server.url, hostStorage) : await openStorage(server.url);
	if (hostStorage) {
		registerStorageFlush(purge => purge ? hostStorage.purgeSession(server.url) : hostStorage.flush());
		onLeave(hostStorage.flush);
		effect(() => {
			if (lifecycle() !== 'active') hostStorage.flush();
		});
	}
	const jar = cookieJar(server.url, installed ? undefined : storage);
	const base = host.fetch;
	const transport = installed ? createHostTransport(server.url, base, undefined, localAccess(storage, askForLocalAccess)) : null;
	registerCredentialClear(() => {
		jar.clear();
		transport?.clear();
	});
	const page: any = new EventTarget();

	const createElement = document.createElement.bind(document);
	document.createElement = (tag: string) => {
		if (tag === 'canvas') return new OffscreenCanvas(1, 1);
		const element = createElement(tag);
		if (tag === 'input') element.click = () => void pick(element);
		if (tag === 'a') element.click = () => void save(element.getAttribute('download') || 'download', element.href);
		return element;
	};
	if (isAvailable) Object.defineProperty(document, 'title', {set: title => untracked(windows)[0]?.set({title})});
	Object.defineProperty(document, 'cookie', {
		get: () => jar.documentCookie(server.url),
		set: (line: string) => jar.setDocumentCookie(line, server.url),
	});

	if (transport) {
		host.fetch = transport.fetch;
	} else {
		host.fetch = async (input: any, init: any = {}) => {
			const url = new URL(String(input?.url ?? input), server.url).href;
			if (!url.startsWith(`${server.url}/`)) return base(input, init);
			const omit = init.credentials === 'omit' || input?.credentials === 'omit';
			const headers = new Headers(init.headers ?? input?.headers);
			if (omit) headers.delete('cookie');
			else {
				const cookieHeader = jar.header(url);
				if (cookieHeader) headers.set('cookie', cookieHeader);
				else headers.delete('cookie');
			}
			const requestGeneration = jar.generation;
			const response = await base(input?.url ? input : url, {...init, headers, redirect: 'error'});
			if (!omit && jar.generation === requestGeneration) jar.take(response.headers.getSetCookie(), url);
			return response;
		};
	}
	host.localStorage = storage;
	host.structuredClone ??= (value: any) => JSON.parse(JSON.stringify(value));
	host.NodeFilter ??= dom.NodeFilter;
	host.DOMParser ??= DOMParser;
	host.XMLSerializer ??= class {
		serializeToString(node: {toString(): string}) {
			return node.toString();
		}
	};

	Object.assign(page, {
		...dom,
		Path2D,
		DOMRect: class {
			left = 0;
			top = 0;
			width = 0;
			height = 0;
		},
		matchMedia,
		requestAnimationFrame: host.requestAnimationFrame,
		cancelAnimationFrame: host.cancelAnimationFrame,
		open: (url: string) => void openUrl(new URL(url, server.url).href),
		getComputedStyle: () => ({getPropertyValue: () => ''}),
		location: {
			origin: server.url,
			get href() {
				return server.url;
			},
			set href(url: string) {
				openUrl(new URL(url, server.url).href);
			},
			assign: (url: string) => void openUrl(new URL(url, server.url).href),
		},
		navigator: {
			language: locale(),
			platform: platform.os,
			userAgent: `nsh ${platform.os}`,
			clipboard: {writeText: (text: string) => Clipboard.writeText(text)},
		},
	});
	Object.defineProperties(page, {
		innerWidth: {get: () => untracked(windowSize).width},
		innerHeight: {get: () => untracked(windowSize).height},
	});
	effect(() => {
		windowSize();
		untracked(() => page.dispatchEvent(new Event('resize')));
	});
	const press = (keystroke: string) => {
		const parts = keystroke.split('+');
		const key = keystroke === 'shift+/' ? '?' : parts.at(-1) === 'escape' ? 'Escape' : parts.at(-1);
		page.dispatchEvent(
			Object.assign(new Event('keydown', {cancelable: true}), {
				key,
				ctrlKey: parts.includes('mod'),
				metaKey: false,
				altKey: false,
				shiftKey: parts.includes('shift'),
			})
		);
		document.dispatchEvent(Object.assign(new dom.Event('keydown'), {key}));
	};
	KEYS.forEach(key => keymap.bind(key, () => press(key), {when: 'always', passThrough: key === 'escape'}));
	TYPING_KEYS.forEach(key => keymap.bind(key, () => press(key), {when: 'notEditing'}));
	// The instance made as the module loaded found no document; `sanitizeSvg` uses that one.
	Object.assign(DOMPurify, DOMPurify(page));
	return page;
}
