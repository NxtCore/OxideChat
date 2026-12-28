// The document native targets parse and sanitize HTML with, and the cookies their network stacks do not keep.
import {parseHTML} from 'linkedom';

const BLANK = '<!doctype html><html><head></head><body></body></html>';
const HTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
const NodeFilter = {SHOW_ELEMENT: 1, SHOW_TEXT: 4, SHOW_CDATA_SECTION: 8, SHOW_PROCESSING_INSTRUCTION: 64, SHOW_COMMENT: 128};

let ready = false;

/** DOMPurify reads nodes through their prototypes' accessors: with a field in the place of one it sanitizes nothing. */
function asAccessors({Node, Element}: any) {
	if (ready) return;
	ready = true;
	for (const name of ['ownerDocument', 'nodeType', 'parentNode']) {
		const field = Symbol(name);
		Object.defineProperty(Node.prototype, name, {
			get() {
				return this[field];
			},
			set(value) {
				this[field] = value;
			},
			configurable: true,
		});
	}
	Object.defineProperty(Element.prototype, 'namespaceURI', {
		get() {
			for (let node = this; node; node = node.parentNode) {
				if (node.localName?.toLowerCase() === 'foreignobject' && node !== this) return HTML;
				if (node.localName === 'svg') return SVG;
			}
			return HTML;
		},
		configurable: true,
	});
}

export function openDocument(): any {
	asAccessors(parseHTML(BLANK));
	const dom: any = parseHTML(BLANK);
	const {document} = dom;
	const blank = () => parseHTML(BLANK).document;
	Object.defineProperty(document, 'implementation', {value: {createHTMLDocument: blank, createDocument: blank}});
	document.createNodeIterator = (root: any, show: number) => root.ownerDocument.createTreeWalker(root, show);
	return {
		document,
		DOMParser: class {
			parseFromString(html: string) {
				return parseHTML(`<!doctype html><html><head></head><body>${html}</body></html>`).document;
			}
		},
		MutationObserver: dom.MutationObserver,
		Node: dom.Node,
		Element: dom.Element,
		HTMLElement: dom.HTMLElement,
		HTMLTextAreaElement: dom.HTMLTextAreaElement,
		HTMLFormElement: dom.HTMLFormElement,
		HTMLTemplateElement: dom.HTMLTemplateElement,
		NamedNodeMap: dom.NamedNodeMap ?? class {},
		NodeFilter,
		Event: dom.Event,
	};
}

const points = (value: string) => parseFloat(value) * (value.endsWith('rem') ? 16 : 1);

/** Whether a media query of the app holds. Throws on one it cannot read, so a new query does not silently never match. */
export function matchesMedia(query: string, on: {width: number; scheme: string; reducedMotion: boolean; mouse: boolean}): boolean {
	return query.split(/\s+and\s+/).every(part => {
		const range = /^\(width\s*([<>]=?)\s*([\d.]+(?:px|rem))\)$/.exec(part);
		if (range) {
			const limit = points(range[2]);
			if (range[1].endsWith('=') && on.width === limit) return true;
			return range[1][0] === '<' ? on.width < limit : on.width > limit;
		}
		const [, name, value = ''] = /^\(([\w-]+):\s*([^)]+)\)$/.exec(part) ?? [];
		if (name === 'min-width') return on.width >= points(value);
		if (name === 'max-width') return on.width <= points(value);
		if (name === 'prefers-color-scheme') return on.scheme === value;
		if (name === 'prefers-reduced-motion') return on.reducedMotion === (value === 'reduce');
		if (name === 'hover' || name === 'any-hover') return on.mouse === (value === 'hover');
		if (name === 'pointer' || name === 'any-pointer') return on.mouse === (value === 'fine');
		throw new Error(`No native answer for the media query ${query}`);
	});
}

const COOKIES = 'cookies';

interface CookieEntry {
	value: string;
	expires?: number;
	httpOnly: boolean;
	secure: boolean;
	path: string;
}

interface CookieStorage {
	getItem: (key: string) => string | null;
	removeItem: (key: string) => void;
}

export function cookieJar(origin: string, storage?: CookieStorage, now = Date.now) {
	if (storage) {
		try {
			storage.removeItem(COOKIES);
		} catch {}
	}
	const jar = new Map<string, CookieEntry>();
	const originUrl = new URL(origin);
	let generation = 0;

	function matches(entry: CookieEntry, url: URL): boolean {
		if (entry.expires !== undefined && entry.expires <= now()) return false;
		if (url.origin !== originUrl.origin) return false;
		if (entry.secure && url.protocol !== 'https:' && url.protocol !== 'wss:') return false;
		const requestPath = url.pathname;
		const cookiePath = entry.path;
		if (!requestPath.startsWith(cookiePath)) return false;
		if (cookiePath !== '/' && !cookiePath.endsWith('/') && requestPath.length > cookiePath.length && requestPath[cookiePath.length] !== '/') return false;
		return true;
	}

	function parse(line: string, url: URL, allowHttpOnly: boolean): {name: string; entry: CookieEntry} | null {
		const [pair, ...attributes] = line.split(';').map(part => part.trim());
		const at = pair.indexOf('=');
		if (at < 1) return null;
		const name = pair.slice(0, at);
		const attribute = (attrName: string) => attributes.find(item => item.toLowerCase().startsWith(`${attrName}=`))?.slice(attrName.length + 1);
		const hasAttr = (attrName: string) => attributes.some(item => item.toLowerCase() === attrName || item.toLowerCase().startsWith(`${attrName}=`));
		const httpOnly = hasAttr('httponly');
		if (httpOnly && !allowHttpOnly) return null;
		const domain = attribute('domain');
		if (domain && originUrl.hostname !== domain.replace(/^\./, '').toLowerCase()) return null;
		const age = attribute('max-age');
		const date = attribute('expires');
		const expires = age !== undefined ? now() + Number(age) * 1000 : date ? Date.parse(date) : undefined;
		return {
			name,
			entry: {
				value: pair.slice(at + 1),
				expires,
				httpOnly,
				secure: hasAttr('secure'),
				path: attribute('path') ?? '/',
			},
		};
	}

	return {
		get generation() {
			return generation;
		},
		header(url: string): string {
			const target = new URL(url, origin);
			return [...jar.entries()]
				.filter(([, entry]) => matches(entry, target))
				.map(([name, entry]) => `${name}=${entry.value}`)
				.join('; ');
		},
		documentCookie(url: string): string {
			const target = new URL(url, origin);
			return [...jar.entries()]
				.filter(([, entry]) => !entry.httpOnly && matches(entry, target))
				.map(([name, entry]) => `${name}=${entry.value}`)
				.join('; ');
		},
		take(lines: string[], url: string) {
			const target = new URL(url, origin);
			if (target.origin !== originUrl.origin) return;
			for (const line of lines) {
				const parsed = parse(line, target, true);
				if (!parsed) continue;
				if (parsed.entry.secure && target.protocol === 'http:') continue;
				if (parsed.entry.expires !== undefined && parsed.entry.expires <= now()) jar.delete(parsed.name);
				else jar.set(parsed.name, parsed.entry);
			}
		},
		setDocumentCookie(line: string, url: string) {
			const target = new URL(url, origin);
			if (target.origin !== originUrl.origin) return;
			const at = line.indexOf('=');
			if (at < 1) return;
			const name = line.slice(0, at).split(';')[0].trim();
			if (jar.get(name)?.httpOnly) return;
			const parsed = parse(line, target, false);
			if (!parsed) return;
			if (parsed.entry.expires !== undefined && parsed.entry.expires <= now()) jar.delete(parsed.name);
			else jar.set(parsed.name, parsed.entry);
		},
		clear() {
			generation++;
			jar.clear();
		},
	};
}
