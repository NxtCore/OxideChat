import {evaluateExpression, isSafeStateKey, sanitizeStateValue} from './sandbox';
import {isAllowedProp, isKnownComponent, VOID_COMPONENTS, type InteractiveComponentName} from './schema';

export type PropValue = {kind: 'literal'; value: string | boolean} | {kind: 'expr'; source: string};

export interface UiElementNode {
	kind: 'element';
	tag: InteractiveComponentName;
	props: Record<string, PropValue>;
	children: UiNode[];
	selfClosing: boolean;
}

export interface UiTextNode {
	kind: 'text';
	text: string;
}

export interface UiExprNode {
	kind: 'expr';
	source: string;
}

export type UiNode = UiElementNode | UiTextNode | UiExprNode;

export type ContentSegment =
	| {type: 'markdown'; content: string; index: number}
	| {type: 'ui'; source: string; nodes: UiNode[]; complete: boolean; index: number};

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;

function matchTopLevelOpeningTag(trimmedLine: string): InteractiveComponentName | null {
	if (!trimmedLine.startsWith('<')) return null;
	const match = /^<([A-Z][A-Za-z0-9]*)(?=[\s/>]|$)/.exec(trimmedLine);
	if (!match) return null;
	const name = match[1]!;
	return isKnownComponent(name) ? name : null;
}

export function hasInteractiveUi(content: string): boolean {
	if (!content || !content.includes('<')) return false;
	const lines = content.split('\n');
	let fenceChar = '';
	let fenceLen = 0;

	for (const line of lines) {
		const fenceMatch = FENCE_RE.exec(line);
		if (fenceMatch) {
			const marker = fenceMatch[1]!;
			if (!fenceChar) {
				fenceChar = marker[0]!;
				fenceLen = marker.length;
				continue;
			}
			if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim().length === marker.length) {
				fenceChar = '';
				fenceLen = 0;
				continue;
			}
		}
		if (fenceChar) continue;
		if (matchTopLevelOpeningTag(line.trimStart())) return true;
	}
	return false;
}

interface ParsedTagResult {
	nodes: UiNode[];
	endIndex: number;
	complete: boolean;
}

function skipWhitespace(src: string, pos: number): number {
	while (pos < src.length && /\s/.test(src[pos]!)) pos++;
	return pos;
}

function readBalancedBraces(src: string, openPos: number): {source: string; nextPos: number; closed: boolean} {
	let i = openPos + 1;
	let depth = 1;
	let quote: string | null = null;
	while (i < src.length && depth > 0) {
		const ch = src[i]!;
		if (quote) {
			if (ch === '\\' && i + 1 < src.length) {
				i += 2;
				continue;
			}
			if (ch === quote) quote = null;
			i++;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === '`') {
			quote = ch;
		} else if (ch === '{') {
			depth++;
		} else if (ch === '}') {
			depth--;
			if (depth === 0) {
				return {source: src.slice(openPos + 1, i), nextPos: i + 1, closed: true};
			}
		}
		i++;
	}
	return {source: src.slice(openPos + 1), nextPos: src.length, closed: false};
}

function readQuotedString(src: string, quotePos: number): {value: string; nextPos: number; closed: boolean} {
	const quote = src[quotePos]!;
	let i = quotePos + 1;
	let out = '';
	while (i < src.length) {
		const ch = src[i]!;
		if (ch === '\\' && i + 1 < src.length) {
			const esc = src[i + 1]!;
			out += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc === 'r' ? '\r' : esc;
			i += 2;
			continue;
		}
		if (ch === quote) {
			return {value: out, nextPos: i + 1, closed: true};
		}
		out += ch;
		i++;
	}
	return {value: out, nextPos: src.length, closed: false};
}

interface OpenTagParse {
	rawName: string;
	props: Record<string, PropValue>;
	selfClosing: boolean;
	closed: boolean;
	nextPos: number;
	broken?: boolean;
}

function brokenTag(src: string, start: number, rawName: string): OpenTagParse {
	const lineEnd = src.indexOf('\n', start);
	return {rawName, props: {}, selfClosing: true, closed: false, nextPos: lineEnd === -1 ? src.length : lineEnd, broken: true};
}

function parseOpeningTag(src: string, start: number, streaming: boolean): OpenTagParse | null {
	const nameMatch = /^<([A-Za-z][A-Za-z0-9_-]*)/.exec(src.slice(start));
	if (!nameMatch) return null;
	const rawName = nameMatch[1]!;
	let pos = start + nameMatch[0].length;
	const known = isKnownComponent(rawName) ? rawName : null;
	const props: Record<string, PropValue> = {};

	while (pos < src.length) {
		pos = skipWhitespace(src, pos);
		if (pos >= src.length) {
			return {rawName, props, selfClosing: false, closed: false, nextPos: pos};
		}
		if (src[pos] === '/' && src[pos + 1] === '>') {
			return {rawName, props, selfClosing: true, closed: true, nextPos: pos + 2};
		}
		if (src[pos] === '>') {
			return {rawName, props, selfClosing: false, closed: true, nextPos: pos + 1};
		}
		if (src[pos] === '/' && pos + 1 >= src.length) {
			return {rawName, props, selfClosing: true, closed: false, nextPos: src.length};
		}

		const attrMatch = /^([A-Za-z_][A-Za-z0-9_-]*)/.exec(src.slice(pos));
		if (!attrMatch) {
			pos++;
			continue;
		}
		const attrName = attrMatch[1]!;
		pos += attrMatch[0].length;
		pos = skipWhitespace(src, pos);

		let val: PropValue | null = {kind: 'literal', value: true};
		if (src[pos] === '=') {
			pos = skipWhitespace(src, pos + 1);
			if (pos >= src.length) {
				val = null;
			} else if (src[pos] === '"' || src[pos] === "'") {
				const str = readQuotedString(src, pos);
				if (!str.closed && !streaming) return brokenTag(src, start, rawName);
				pos = str.nextPos;
				val = str.closed || streaming ? {kind: 'literal', value: str.value} : null;
			} else if (src[pos] === '{') {
				const expr = readBalancedBraces(src, pos);
				if (!expr.closed && !streaming) return brokenTag(src, start, rawName);
				pos = expr.nextPos;
				val = expr.closed ? {kind: 'expr', source: expr.source} : null;
			} else {
				const bareStart = pos;
				while (pos < src.length && !/[\s/>]/.test(src[pos]!)) pos++;
				const bare = src.slice(bareStart, pos);
				if (bare === 'true' || bare === 'false') {
					val = {kind: 'literal', value: bare === 'true'};
				} else if (bare) {
					val = {kind: 'literal', value: bare};
				} else {
					val = null;
				}
			}
		}

		if (known && val && isAllowedProp(known, attrName)) {
			props[attrName] = val;
		}
	}

	return {rawName, props, selfClosing: false, closed: false, nextPos: pos};
}

function appendTextWithExpressions(text: string, target: UiNode[], streaming: boolean) {
	let i = 0;
	let buf = '';
	const flushText = () => {
		if (buf) {
			target.push({kind: 'text', text: buf});
			buf = '';
		}
	};

	while (i < text.length) {
		if (text[i] === '{') {
			const expr = readBalancedBraces(text, i);
			if (expr.closed) {
				flushText();
				if (expr.source.trim()) {
					target.push({kind: 'expr', source: expr.source.trim()});
				}
				i = expr.nextPos;
				continue;
			}
			if (streaming) {
				flushText();
				return;
			}
		}
		buf += text[i]!;
		i++;
	}
	flushText();
}

function parseUiBlockFrom(src: string, start: number, streaming: boolean): ParsedTagResult {
	interface StackFrame {
		rawName: string;
		node: UiElementNode | null;
	}

	const rootNodes: UiNode[] = [];
	const stack: StackFrame[] = [];
	let pos = start;
	let complete = true;

	const currentChildren = (): UiNode[] | null => {
		for (let i = stack.length - 1; i >= 0; i--) {
			if (stack[i]!.node === null) return null;
		}
		return stack.length === 0 ? rootNodes : stack[stack.length - 1]!.node!.children;
	};

	while (pos < src.length) {
		if (stack.length === 0) {
			const wsEnd = skipWhitespace(src, pos);
			if (wsEnd >= src.length) {
				pos = wsEnd;
				break;
			}
			const nextSlice = src.slice(wsEnd);
			if (!matchTopLevelOpeningTag(nextSlice)) {
				break;
			}
			pos = wsEnd;
		}

		const nextTagIdx = src.indexOf('<', pos);
		if (nextTagIdx === -1) {
			if (stack.length > 0) {
				const target = currentChildren();
				if (target) appendTextWithExpressions(src.slice(pos), target, streaming);
				complete = false;
			}
			pos = src.length;
			break;
		}

		if (nextTagIdx > pos && stack.length > 0) {
			const target = currentChildren();
			if (target) appendTextWithExpressions(src.slice(pos, nextTagIdx), target, streaming);
		}
		pos = nextTagIdx;

		if (src[pos + 1] === '/') {
			const closeMatch = /^<\/([A-Za-z][A-Za-z0-9_-]*)\s*>/.exec(src.slice(pos));
			if (!closeMatch) {
				if (streaming && /^<\/[A-Za-z0-9_-]*\s*$/.test(src.slice(pos))) {
					complete = false;
					pos = src.length;
					break;
				}
				const target = currentChildren();
				if (target) target.push({kind: 'text', text: '<'});
				pos++;
				continue;
			}
			const closeName = closeMatch[1]!;
			pos += closeMatch[0].length;
			let foundIdx = -1;
			for (let i = stack.length - 1; i >= 0; i--) {
				if (stack[i]!.rawName === closeName) {
					foundIdx = i;
					break;
				}
			}
			if (foundIdx !== -1) {
				stack.length = foundIdx;
			}
			continue;
		}

		if (src.startsWith('<!--', pos)) {
			const endComment = src.indexOf('-->', pos + 4);
			pos = endComment === -1 ? src.length : endComment + 3;
			continue;
		}

		const open = parseOpeningTag(src, pos, streaming);
		if (!open) {
			if (stack.length === 0) break;
			const target = currentChildren();
			if (target) target.push({kind: 'text', text: '<'});
			pos++;
			continue;
		}

		pos = open.nextPos;
		if (open.broken) continue;
		if (!open.closed) {
			complete = false;
			if (!streaming) break;
		}

		const known = isKnownComponent(open.rawName) ? open.rawName : null;
		const isSelfClosing = open.selfClosing || (known !== null && VOID_COMPONENTS.has(known));

		if (known) {
			const el: UiElementNode = {
				kind: 'element',
				tag: known,
				props: open.props,
				children: [],
				selfClosing: isSelfClosing,
			};
			const target = currentChildren();
			if (target) {
				if (open.closed || !isSelfClosing) {
					target.push(el);
				}
			}
			if (!isSelfClosing) {
				stack.push({rawName: open.rawName, node: el});
			}
		} else if (!isSelfClosing) {
			stack.push({rawName: open.rawName, node: null});
		}
	}

	if (stack.length > 0) {
		complete = false;
	}

	return {nodes: rootNodes, endIndex: pos, complete};
}

export function parseInteractiveUi(source: string, streaming = false): {nodes: UiNode[]; complete: boolean} {
	const result = parseUiBlockFrom(source, 0, streaming);
	return {nodes: result.nodes, complete: result.complete};
}

export function splitInteractiveSegments(content: string, streaming = false): ContentSegment[] {
	if (!content) return [];
	if (!hasInteractiveUi(content)) {
		return [{type: 'markdown', content, index: 0}];
	}

	const segments: ContentSegment[] = [];
	let mdStart = 0;
	let pos = 0;
	let fenceChar = '';
	let fenceLen = 0;

	const pushMarkdown = (end: number) => {
		const slice = content.slice(mdStart, end);
		if (slice.trim().length > 0) {
			segments.push({type: 'markdown', content: slice, index: segments.length});
		}
	};

	while (pos < content.length) {
		const lineEnd = content.indexOf('\n', pos);
		const nextLinePos = lineEnd === -1 ? content.length : lineEnd + 1;
		const line = content.slice(pos, lineEnd === -1 ? content.length : lineEnd);

		const fenceMatch = FENCE_RE.exec(line);
		if (fenceMatch) {
			const marker = fenceMatch[1]!;
			if (!fenceChar) {
				fenceChar = marker[0]!;
				fenceLen = marker.length;
				pos = nextLinePos;
				continue;
			}
			if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim().length === marker.length) {
				fenceChar = '';
				fenceLen = 0;
				pos = nextLinePos;
				continue;
			}
		}

		if (!fenceChar) {
			const trimmed = line.trimStart();
			if (matchTopLevelOpeningTag(trimmed)) {
				const tagOffset = pos + (line.length - trimmed.length);
				const parsed = parseUiBlockFrom(content, tagOffset, streaming);
				if (parsed.nodes.length > 0 || (streaming && !parsed.complete)) {
					pushMarkdown(pos);
					segments.push({
						type: 'ui',
						source: content.slice(tagOffset, parsed.endIndex),
						nodes: parsed.nodes,
						complete: parsed.complete,
						index: segments.length,
					});
					pos = parsed.endIndex;
					if (pos < content.length && content[pos] === '\n') pos++;
					mdStart = pos;
					continue;
				}
			}
		}

		pos = nextLinePos;
	}

	pushMarkdown(content.length);
	return segments;
}

export function resolvePropValue(prop: PropValue | undefined, state: Record<string, unknown>): unknown {
	if (!prop) return undefined;
	if (prop.kind === 'literal') return prop.value;
	const res = evaluateExpression(prop.source, state);
	return res.ok ? res.value : undefined;
}

export function resolveProps(props: Record<string, PropValue>, state: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [key, val] of Object.entries(props)) {
		out[key] = resolvePropValue(val, state);
	}
	return out;
}

export function collectInitialState(nodes: UiNode[], baseState: Record<string, unknown> = {}): Record<string, unknown> {
	const initial: Record<string, unknown> = {...baseState};
	const visit = (list: UiNode[]) => {
		if (!Array.isArray(list)) return;
		for (const node of list) {
			if (node.kind !== 'element') continue;
			if (node.tag === 'State') {
				for (const [key, prop] of Object.entries(node.props)) {
					if (!isSafeStateKey(key)) continue;
					const val = resolvePropValue(prop, initial);
					const clean = sanitizeStateValue(val);
					if (clean !== undefined) {
						initial[key] = clean;
					}
				}
			}
			if (node.children.length > 0) visit(node.children);
		}
	};
	visit(nodes);
	return initial;
}
