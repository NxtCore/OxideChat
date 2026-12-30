/** Changes a user made to an SVG in the editor; texts and parts are addressed by their position in the file. */
export interface SvgEdits {
	colors: Record<string, string>;
	texts: Record<number, string>;
	hidden: number[];
}

export interface SvgPart {
	index: number;
	/** `null` for a part the model left unnamed. */
	name: string | null;
}

export const noSvgEdits = (): SvgEdits => ({colors: {}, texts: {}, hidden: []});

export const hasSvgEdits = (edits: SvgEdits) => edits.hidden.length > 0 || Object.keys(edits.colors).length > 0 || Object.keys(edits.texts).length > 0;

/** shortcut: only hex colours and plain rgb() ones, which Recraft writes, are listed; add named ones once models are seen to use them. */
const COLOR = /(?<![\w-])((?:fill|stroke|stop-color|flood-color|lighting-color|color)\s*(?:=\s*["']|:\s*))(#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![\w-])|rgb\(\s*\d{1,3}(?:\s*,\s*|\s+)\d{1,3}(?:\s*,\s*|\s+)\d{1,3}\s*\))/gi;

/** `#abc`, `#AABBCC` and `rgb(170, 187, 204)` as `#aabbcc`. */
function longHex(color: string): string {
	if (!color.startsWith('#')) return `#${color.match(/\d+/g)!.map(part => Math.min(255, Number(part)).toString(16).padStart(2, '0')).join('')}`;
	return (color.length === 4 ? `#${[...color.slice(1)].map(digit => digit + digit).join('')}` : color).toLowerCase();
}

/** The colours of an SVG as six-digit hex values, the most used first. */
export function svgColors(markup: string): string[] {
	const uses = new Map<string, number>();
	for (const match of markup.matchAll(COLOR)) {
		const hex = longHex(match[2]!);
		uses.set(hex, (uses.get(hex) ?? 0) + 1);
	}
	return [...uses].sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
}

export const recolorSvg = (markup: string, colors: Record<string, string>) =>
	markup.replace(COLOR, (_, before: string, hex: string) => before + (colors[longHex(hex)] ?? hex));

/** `hero-title` or `heroTitle` as `Hero title`, without a leading counter such as `s13-`. */
export function partName(id: string): string {
	const words = id
		.replace(/([a-z])([A-Z])/g, '$1 $2')
		.replace(/[-_.\s]+/g, ' ')
		.replace(/^[a-z]?\d+ /i, '')
		.trim()
		.toLowerCase();
	return words.charAt(0).toUpperCase() + words.slice(1);
}

function parse(markup: string): Document {
	const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
	if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') throw new Error('invalid SVG');
	return doc;
}

const NOT_DRAWN = ['defs', 'style', 'title', 'desc', 'metadata', 'script', 'symbol'];

function partElements(doc: Document): SVGElement[] {
	let children = [...doc.documentElement.children];
	const drawn = () => children.filter(child => !NOT_DRAWN.includes(child.localName)) as SVGElement[];
	while (drawn().length === 1 && drawn()[0]!.localName === 'g') children = [...drawn()[0]!.children];
	return drawn();
}

const textElements = (doc: Document) => [...doc.querySelectorAll('text, tspan')].filter(element => element.children.length === 0 && element.textContent?.trim());

/** What the editor offers for an SVG. Throws when the markup is not an SVG. */
export function readSvg(markup: string): {texts: string[]; parts: SvgPart[]} {
	const doc = parse(markup);
	return {
		texts: textElements(doc).map(element => element.textContent!.trim()),
		parts: partElements(doc).map((element, index) => ({index, name: element.id ? partName(element.id) : null})),
	};
}

/** The SVG with the edits applied; `focus` fades every other part out. */
export function applySvgEdits(markup: string, edits: SvgEdits, focus: number | null = null): string {
	const doc = parse(recolorSvg(markup, edits.colors));
	const texts = textElements(doc);
	for (const [index, text] of Object.entries(edits.texts)) {
		const element = texts[Number(index)];
		if (element) element.textContent = text;
	}
	partElements(doc).forEach((element, index) => {
		if (edits.hidden.includes(index)) element.style.display = 'none';
		else if (focus !== null && index !== focus) element.style.opacity = '0.12';
	});
	return new XMLSerializer().serializeToString(doc);
}

/** Draws pictures over each other, back to front, into one PNG; `background` fills what they leave transparent. */
export async function toPng(urls: string[], width: number, height: number, background?: string): Promise<Blob> {
	const canvas = Object.assign(document.createElement('canvas'), {width, height});
	const context = canvas.getContext('2d')!;
	if (background) {
		context.fillStyle = background;
		context.fillRect(0, 0, width, height);
	}
	for (const url of urls) {
		const image = new Image(width, height);
		image.src = url;
		await image.decode();
		context.drawImage(image, 0, 0, width, height);
	}
	return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('PNG export failed'))), 'image/png'));
}

export function saveAs(url: string, filename: string) {
	Object.assign(document.createElement('a'), {href: url, download: filename}).click();
}

/** An address that shows SVG markup in an `<img>`, where it can run nothing. */
export const svgUrl = (markup: string) => `data:image/svg+xml,${encodeURIComponent(markup)}`;
