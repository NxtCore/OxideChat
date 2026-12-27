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

/** The server's cookies, which the native network stacks do not keep. */
// shortcut: one jar for one server, kept unencrypted in the app's own directory, move it to the system's key store before a release.
export function cookieJar(storage: {getItem: (key: string) => string | null; setItem: (key: string, value: string) => void}, now = Date.now) {
	const jar: Record<string, {value: string; expires?: number}> = JSON.parse(storage.getItem(COOKIES) ?? '{}');
	return {
		header() {
			return Object.entries(jar)
				.filter(([, cookie]) => !cookie.expires || cookie.expires > now())
				.map(([name, cookie]) => `${name}=${cookie.value}`)
				.join('; ');
		},
		take(lines: string[]) {
			if (!lines.length) return;
			for (const line of lines) {
				const [pair, ...attributes] = line.split(';').map(part => part.trim());
				const at = pair.indexOf('=');
				if (at < 1) continue;
				const attribute = (name: string) => attributes.find(item => item.toLowerCase().startsWith(`${name}=`))?.slice(name.length + 1);
				const age = attribute('max-age');
				const date = attribute('expires');
				const expires = age !== undefined ? now() + Number(age) * 1000 : date ? Date.parse(date) : undefined;
				if (expires !== undefined && expires <= now()) delete jar[pair.slice(0, at)];
				else jar[pair.slice(0, at)] = {value: pair.slice(at + 1), expires};
			}
			storage.setItem(COOKIES, JSON.stringify(jar));
		},
	};
}
