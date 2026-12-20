const MAX_EXPRESSION_LENGTH = 2000;
const MAX_STEPS = 1000;
const MAX_DEPTH = 24;
const MAX_STRING_LENGTH = 10000;
const MAX_RANGE_ITEMS = 200;

export const BLOCKED_KEYS = new Set([
	'__proto__',
	'prototype',
	'constructor',
	'__defineGetter__',
	'__defineSetter__',
	'__lookupGetter__',
	'__lookupSetter__',
	'toString',
	'valueOf',
	'hasOwnProperty',
]);

export function isSafeStateKey(key: string): boolean {
	return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && key.length <= 128 && !BLOCKED_KEYS.has(key);
}

type TokenType =
	| 'number'
	| 'string'
	| 'template'
	| 'ident'
	| 'op'
	| 'punc'
	| 'eof';

interface Token {
	type: TokenType;
	value: string;
	parts?: Array<{kind: 'text'; value: string} | {kind: 'expr'; value: string}>;
}

class SandboxLimitError extends Error {}

function tokenize(source: string): Token[] {
	const tokens: Token[] = [];
	let i = 0;
	const len = source.length;

	while (i < len) {
		const ch = source[i]!;
		if (/\s/.test(ch)) {
			i++;
			continue;
		}

		if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < len && /[0-9]/.test(source[i + 1]!))) {
			let start = i;
			let hasDot = ch === '.';
			i++;
			while (i < len) {
				const c = source[i]!;
				if (/[0-9]/.test(c)) {
					i++;
				} else if (c === '.' && !hasDot) {
					hasDot = true;
					i++;
				} else if ((c === 'e' || c === 'E') && i + 1 < len) {
					i++;
					if (source[i] === '+' || source[i] === '-') i++;
				} else {
					break;
				}
			}
			tokens.push({type: 'number', value: source.slice(start, i)});
			continue;
		}

		if (ch === '"' || ch === "'") {
			const quote = ch;
			i++;
			let out = '';
			while (i < len && source[i] !== quote) {
				if (source[i] === '\\' && i + 1 < len) {
					i++;
					const esc = source[i]!;
					out += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc === 'r' ? '\r' : esc;
				} else {
					out += source[i]!;
				}
				i++;
			}
			if (i >= len) throw new Error('Unterminated string');
			i++;
			tokens.push({type: 'string', value: out});
			continue;
		}

		if (ch === '`') {
			i++;
			const parts: Array<{kind: 'text'; value: string} | {kind: 'expr'; value: string}> = [];
			let text = '';
			while (i < len && source[i] !== '`') {
				if (source[i] === '\\' && i + 1 < len) {
					i++;
					const esc = source[i]!;
					text += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc === 'r' ? '\r' : esc;
					i++;
					continue;
				}
				if (source[i] === '$' && source[i + 1] === '{') {
					if (text) {
						parts.push({kind: 'text', value: text});
						text = '';
					}
					i += 2;
					let depth = 1;
					const exprStart = i;
					while (i < len && depth > 0) {
						if (source[i] === '{') depth++;
						else if (source[i] === '}') depth--;
						else if (source[i] === '"' || source[i] === "'") {
							const q = source[i]!;
							i++;
							while (i < len && source[i] !== q) {
								if (source[i] === '\\') i++;
								i++;
							}
						}
						if (depth > 0) i++;
					}
					if (depth !== 0) throw new Error('Unterminated template expression');
					parts.push({kind: 'expr', value: source.slice(exprStart, i)});
					i++;
					continue;
				}
				text += source[i]!;
				i++;
			}
			if (i >= len) throw new Error('Unterminated template string');
			if (text) parts.push({kind: 'text', value: text});
			i++;
			tokens.push({type: 'template', value: '', parts});
			continue;
		}

		if (/[A-Za-z_$]/.test(ch)) {
			const start = i;
			i++;
			while (i < len && /[A-Za-z0-9_$]/.test(source[i]!)) i++;
			tokens.push({type: 'ident', value: source.slice(start, i)});
			continue;
		}

		const three = source.slice(i, i + 3);
		if (three === '===' || three === '!==') {
			tokens.push({type: 'op', value: three});
			i += 3;
			continue;
		}

		const two = source.slice(i, i + 2);
		if (['==', '!=', '<=', '>=', '&&', '||', '??', '**'].includes(two)) {
			tokens.push({type: 'op', value: two});
			i += 2;
			continue;
		}

		if ('+-*/%<>!?:'.includes(ch)) {
			tokens.push({type: 'op', value: ch});
			i++;
			continue;
		}

		if ('()[]{},.'.includes(ch)) {
			tokens.push({type: 'punc', value: ch});
			i++;
			continue;
		}

		throw new Error(`Unexpected token: ${ch}`);
	}

	tokens.push({type: 'eof', value: ''});
	return tokens;
}

function toNum(v: unknown): number {
	if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
	if (typeof v === 'boolean') return v ? 1 : 0;
	if (typeof v === 'string' && v.trim() !== '') {
		const n = Number(v);
		return Number.isFinite(n) ? n : 0;
	}
	return 0;
}

function clampString(value: string): string {
	return value.length > MAX_STRING_LENGTH ? value.slice(0, MAX_STRING_LENGTH) : value;
}

const PURE_FUNCTIONS: Record<string, (...args: unknown[]) => unknown> = {
	round: (x, decimals) => {
		const n = toNum(x);
		if (decimals === undefined) return Math.round(n);
		const d = Math.max(0, Math.min(10, Math.trunc(toNum(decimals))));
		const factor = 10 ** d;
		return Math.round(n * factor) / factor;
	},
	floor: x => Math.floor(toNum(x)),
	ceil: x => Math.ceil(toNum(x)),
	abs: x => Math.abs(toNum(x)),
	min: (...args) => {
		const nums = args.flatMap(a => (Array.isArray(a) ? a.map(toNum) : [toNum(a)]));
		return nums.length ? Math.min(...nums) : 0;
	},
	max: (...args) => {
		const nums = args.flatMap(a => (Array.isArray(a) ? a.map(toNum) : [toNum(a)]));
		return nums.length ? Math.max(...nums) : 0;
	},
	pow: (a, b) => {
		const r = toNum(a) ** toNum(b);
		return Number.isFinite(r) ? r : 0;
	},
	sqrt: x => {
		const n = toNum(x);
		return n < 0 ? 0 : Math.sqrt(n);
	},
	clamp: (x, lo, hi) => Math.min(toNum(hi), Math.max(toNum(lo), toNum(x))),
	log: x => {
		const n = toNum(x);
		return n > 0 ? Math.log(n) : 0;
	},
	exp: x => {
		const r = Math.exp(toNum(x));
		return Number.isFinite(r) ? r : 0;
	},
	fixed: (x, decimals = 2) => {
		const d = Math.max(0, Math.min(10, Math.trunc(toNum(decimals))));
		return toNum(x).toFixed(d);
	},
	currency: (x, code = 'USD') => {
		const n = toNum(x);
		const currencyCode = typeof code === 'string' && /^[A-Z]{3}$/.test(code.toUpperCase()) ? code.toUpperCase() : 'USD';
		try {
			return new Intl.NumberFormat(undefined, {style: 'currency', currency: currencyCode, maximumFractionDigits: 2}).format(n);
		} catch {
			return `$${n.toFixed(2)}`;
		}
	},
	percent: (x, decimals = 1) => {
		const d = Math.max(0, Math.min(6, Math.trunc(toNum(decimals))));
		return `${toNum(x).toFixed(d)}%`;
	},
	number: x => toNum(x),
	string: x => clampString(x == null ? '' : String(x)),
	bool: x => Boolean(x),
	len: x => (typeof x === 'string' || Array.isArray(x) ? x.length : x && typeof x === 'object' ? Object.keys(x).length : 0),
	sum: arr => (Array.isArray(arr) ? arr.reduce<number>((acc, v) => acc + toNum(v), 0) : toNum(arr)),
	avg: arr => (Array.isArray(arr) && arr.length > 0 ? arr.reduce<number>((acc, v) => acc + toNum(v), 0) / arr.length : 0),
	range: (start, end, step = 1) => {
		const s = toNum(start);
		const e = toNum(end);
		const st = toNum(step) || 1;
		if (st === 0) return [];
		const out: number[] = [];
		if (st > 0) {
			for (let v = s; v < e && out.length < MAX_RANGE_ITEMS; v += st) out.push(v);
		} else {
			for (let v = s; v > e && out.length < MAX_RANGE_ITEMS; v += st) out.push(v);
		}
		return out;
	},
	map: (arr, key) => {
		if (!Array.isArray(arr) || typeof key !== 'string' || BLOCKED_KEYS.has(key)) return [];
		return arr.slice(0, MAX_RANGE_ITEMS).map(item => (item && typeof item === 'object' && Object.hasOwn(item, key) ? (item as Record<string, unknown>)[key] : undefined));
	},
	filter: (arr, key, expected) => {
		if (!Array.isArray(arr) || typeof key !== 'string' || BLOCKED_KEYS.has(key)) return [];
		return arr.slice(0, MAX_RANGE_ITEMS).filter(item => item && typeof item === 'object' && Object.hasOwn(item, key) && (item as Record<string, unknown>)[key] === expected);
	},
	slice: (x, start = 0, end) => {
		const s = Math.trunc(toNum(start));
		const e = end === undefined ? undefined : Math.trunc(toNum(end));
		if (typeof x === 'string' || Array.isArray(x)) return x.slice(s, e);
		return [];
	},
	join: (arr, sep = ', ') => (Array.isArray(arr) ? clampString(arr.map(v => (v == null ? '' : String(v))).join(typeof sep === 'string' ? sep : ', ')) : ''),
	includes: (collection, item) => {
		if (Array.isArray(collection)) return collection.includes(item);
		if (typeof collection === 'string') return collection.includes(String(item ?? ''));
		return false;
	},
	lower: s => clampString(String(s ?? '').toLowerCase()),
	upper: s => clampString(String(s ?? '').toUpperCase()),
	trim: s => clampString(String(s ?? '').trim()),
	if: (cond, a, b) => (cond ? a : b),
};

interface EvalContext {
	state: Record<string, unknown>;
	steps: number;
	depth: number;
}

class ExpressionEvaluator {
	private tokens: Token[];
	private pos = 0;
	private ctx: EvalContext;

	constructor(tokens: Token[], ctx: EvalContext) {
		this.tokens = tokens;
		this.ctx = ctx;
	}

	private tick() {
		this.ctx.steps += 1;
		if (this.ctx.steps > MAX_STEPS) throw new SandboxLimitError('Step limit exceeded');
	}

	private enter<T>(fn: () => T): T {
		this.ctx.depth += 1;
		if (this.ctx.depth > MAX_DEPTH) throw new SandboxLimitError('Depth limit exceeded');
		try {
			return fn();
		} finally {
			this.ctx.depth -= 1;
		}
	}

	private peek(): Token {
		return this.tokens[this.pos] ?? {type: 'eof', value: ''};
	}

	private consume(): Token {
		const tok = this.peek();
		this.pos += 1;
		return tok;
	}

	private match(type: TokenType, value?: string): boolean {
		const tok = this.peek();
		if (tok.type === type && (value === undefined || tok.value === value)) {
			this.pos += 1;
			return true;
		}
		return false;
	}

	parseExpression(): unknown {
		const val = this.parseConditional();
		if (this.peek().type !== 'eof') {
			throw new Error(`Unexpected token: ${this.peek().value}`);
		}
		return val;
	}

	private parseConditional(): unknown {
		return this.enter(() => {
			this.tick();
			const cond = this.parseNullish();
			if (this.match('op', '?')) {
				const thenVal = this.parseConditional();
				if (!this.match('op', ':')) throw new Error('Expected : in conditional');
				const elseVal = this.parseConditional();
				return cond ? thenVal : elseVal;
			}
			return cond;
		});
	}

	private parseNullish(): unknown {
		let left = this.parseOr();
		while (this.match('op', '??')) {
			this.tick();
			const right = this.parseOr();
			left = left !== null && left !== undefined ? left : right;
		}
		return left;
	}

	private parseOr(): unknown {
		let left = this.parseAnd();
		while (this.match('op', '||')) {
			this.tick();
			const right = this.parseAnd();
			left = left || right;
		}
		return left;
	}

	private parseAnd(): unknown {
		let left = this.parseEquality();
		while (this.match('op', '&&')) {
			this.tick();
			const right = this.parseEquality();
			left = left && right;
		}
		return left;
	}

	private parseEquality(): unknown {
		let left = this.parseComparison();
		while (true) {
			const tok = this.peek();
			if (tok.type === 'op' && (tok.value === '==' || tok.value === '!=' || tok.value === '===' || tok.value === '!==')) {
				this.consume();
				this.tick();
				const right = this.parseComparison();
				if (tok.value === '==' || tok.value === '===') left = left === right;
				else left = left !== right;
			} else {
				break;
			}
		}
		return left;
	}

	private parseComparison(): unknown {
		let left = this.parseAdditive();
		while (true) {
			const tok = this.peek();
			if (tok.type === 'op' && (tok.value === '<' || tok.value === '<=' || tok.value === '>' || tok.value === '>=')) {
				this.consume();
				this.tick();
				const right = this.parseAdditive();
				const l = typeof left === 'string' && typeof right === 'string' ? left : toNum(left);
				const r = typeof left === 'string' && typeof right === 'string' ? right : toNum(right);
				if (tok.value === '<') left = l < r;
				else if (tok.value === '<=') left = l <= r;
				else if (tok.value === '>') left = l > r;
				else left = l >= r;
			} else {
				break;
			}
		}
		return left;
	}

	private parseAdditive(): unknown {
		let left = this.parseMultiplicative();
		while (true) {
			const tok = this.peek();
			if (tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
				this.consume();
				this.tick();
				const right = this.parseMultiplicative();
				if (tok.value === '+') {
					if (typeof left === 'string' || typeof right === 'string') {
						left = clampString(String(left ?? '') + String(right ?? ''));
					} else {
						left = toNum(left) + toNum(right);
					}
				} else {
					left = toNum(left) - toNum(right);
				}
			} else {
				break;
			}
		}
		return left;
	}

	private parseMultiplicative(): unknown {
		let left = this.parseExponent();
		while (true) {
			const tok = this.peek();
			if (tok.type === 'op' && (tok.value === '*' || tok.value === '/' || tok.value === '%')) {
				this.consume();
				this.tick();
				const right = this.parseExponent();
				if (tok.value === '*') {
					left = toNum(left) * toNum(right);
				} else if (tok.value === '/') {
					const denom = toNum(right);
					left = denom === 0 ? 0 : toNum(left) / denom;
				} else {
					const denom = toNum(right);
					left = denom === 0 ? 0 : toNum(left) % denom;
				}
			} else {
				break;
			}
		}
		return left;
	}

	private parseExponent(): unknown {
		const base = this.parseUnary();
		if (this.match('op', '**')) {
			this.tick();
			const exp = this.parseExponent();
			const res = toNum(base) ** toNum(exp);
			return Number.isFinite(res) ? res : 0;
		}
		return base;
	}

	private parseUnary(): unknown {
		const tok = this.peek();
		if (tok.type === 'op' && (tok.value === '-' || tok.value === '+' || tok.value === '!')) {
			this.consume();
			this.tick();
			const operand = this.parseUnary();
			if (tok.value === '-') return -toNum(operand);
			if (tok.value === '+') return toNum(operand);
			return !operand;
		}
		return this.parsePostfix();
	}

	private parsePostfix(): unknown {
		let value = this.parsePrimary();
		while (true) {
			if (this.match('punc', '.')) {
				this.tick();
				const prop = this.consume();
				if (prop.type !== 'ident') throw new Error('Expected property name');
				value = readSafeProperty(value, prop.value);
			} else if (this.match('punc', '[')) {
				this.tick();
				const key = this.parseConditional();
				if (!this.match('punc', ']')) throw new Error('Expected ]');
				value = readSafeIndex(value, key);
			} else if (this.peek().type === 'punc' && this.peek().value === '(') {
				throw new Error('Arbitrary function invocation is not allowed');
			} else {
				break;
			}
		}
		return value;
	}

	private parsePrimary(): unknown {
		this.tick();
		const tok = this.peek();

		if (tok.type === 'number') {
			this.consume();
			const n = Number(tok.value);
			return Number.isFinite(n) ? n : 0;
		}

		if (tok.type === 'string') {
			this.consume();
			return clampString(tok.value);
		}

		if (tok.type === 'template') {
			this.consume();
			let out = '';
			for (const part of tok.parts ?? []) {
				if (part.kind === 'text') {
					out += part.value;
				} else {
					const evaluated = evalWithContext(part.value, this.ctx);
					out += evaluated == null ? '' : String(evaluated);
				}
				if (out.length > MAX_STRING_LENGTH) return out.slice(0, MAX_STRING_LENGTH);
			}
			return out;
		}

		if (tok.type === 'ident') {
			this.consume();
			if (tok.value === 'true') return true;
			if (tok.value === 'false') return false;
			if (tok.value === 'null') return null;
			if (tok.value === 'undefined') return undefined;

			if (this.match('punc', '(')) {
				const fn = Object.hasOwn(PURE_FUNCTIONS, tok.value) ? PURE_FUNCTIONS[tok.value] : undefined;
				const args: unknown[] = [];
				if (!this.match('punc', ')')) {
					do {
						args.push(this.parseConditional());
					} while (this.match('punc', ','));
					if (!this.match('punc', ')')) throw new Error('Expected )');
				}
				if (!fn) throw new Error(`Function "${tok.value}" is not allowed`);
				return fn(...args);
			}

			if (BLOCKED_KEYS.has(tok.value)) return undefined;
			return Object.hasOwn(this.ctx.state, tok.value) ? this.ctx.state[tok.value] : undefined;
		}

		if (this.match('punc', '(')) {
			const val = this.parseConditional();
			if (!this.match('punc', ')')) throw new Error('Expected )');
			return val;
		}

		if (this.match('punc', '[')) {
			const items: unknown[] = [];
			if (!this.match('punc', ']')) {
				do {
					if (this.peek().type === 'punc' && this.peek().value === ']') break;
					items.push(this.parseConditional());
				} while (this.match('punc', ','));
				if (!this.match('punc', ']')) throw new Error('Expected ]');
			}
			return items;
		}

		if (this.match('punc', '{')) {
			const obj: Record<string, unknown> = Object.create(null);
			if (!this.match('punc', '}')) {
				do {
					if (this.peek().type === 'punc' && this.peek().value === '}') break;
					const keyTok = this.consume();
					if (keyTok.type !== 'ident' && keyTok.type !== 'string') throw new Error('Expected object key');
					const key = keyTok.value;
					let val: unknown;
					if (this.match('op', ':')) {
						val = this.parseConditional();
					} else if (keyTok.type === 'ident') {
						val = !BLOCKED_KEYS.has(key) && Object.hasOwn(this.ctx.state, key) ? this.ctx.state[key] : undefined;
					} else {
						throw new Error('Expected : after object key');
					}
					if (!BLOCKED_KEYS.has(key)) {
						obj[key] = val;
					}
				} while (this.match('punc', ','));
				if (!this.match('punc', '}')) throw new Error('Expected }');
			}
			return {...obj};
		}

		throw new Error(`Unexpected token: ${tok.value || tok.type}`);
	}
}

function readSafeProperty(target: unknown, prop: string): unknown {
	if (target == null || BLOCKED_KEYS.has(prop)) return undefined;
	if (prop === 'length' && (typeof target === 'string' || Array.isArray(target))) {
		return target.length;
	}
	if (typeof target === 'object' && Object.hasOwn(target, prop)) {
		return (target as Record<string, unknown>)[prop];
	}
	return undefined;
}

function readSafeIndex(target: unknown, index: unknown): unknown {
	if (target == null) return undefined;
	if (Array.isArray(target)) {
		const idx = Math.trunc(toNum(index));
		return idx >= 0 && idx < target.length ? target[idx] : undefined;
	}
	if (typeof index === 'string') {
		return readSafeProperty(target, index);
	}
	return undefined;
}

function evalWithContext(source: string, ctx: EvalContext): unknown {
	const trimmed = source.trim();
	if (!trimmed || trimmed.length > MAX_EXPRESSION_LENGTH) return undefined;
	const tokens = tokenize(trimmed);
	const evaluator = new ExpressionEvaluator(tokens, ctx);
	return evaluator.parseExpression();
}

export function evaluateExpression(source: string, state: Record<string, unknown>): {ok: boolean; value: unknown} {
	try {
		const ctx: EvalContext = {state, steps: 0, depth: 0};
		return {ok: true, value: evalWithContext(source, ctx)};
	} catch {
		return {ok: false, value: undefined};
	}
}

export function evaluateStateUpdates(statements: string, state: Record<string, unknown>): Record<string, unknown> {
	if (!statements || statements.length > MAX_EXPRESSION_LENGTH) return {};
	const nextState: Record<string, unknown> = {...state};
	const patch: Record<string, unknown> = {};
	const ctx: EvalContext = {state: nextState, steps: 0, depth: 0};

	const parts = splitStatements(statements);
	for (const part of parts) {
		const eqIdx = findAssignmentEquals(part);
		if (eqIdx === -1) continue;
		const key = part.slice(0, eqIdx).trim();
		const rhs = part.slice(eqIdx + 1).trim();
		if (!isSafeStateKey(key) || !rhs) continue;
		try {
			const val = evalWithContext(rhs, ctx);
			if (val !== undefined) {
				nextState[key] = val;
				patch[key] = val;
			}
		} catch {
			return {};
		}
	}
	return patch;
}

function splitStatements(source: string): string[] {
	const out: string[] = [];
	let current = '';
	let depth = 0;
	let quote: string | null = null;
	for (let i = 0; i < source.length; i++) {
		const ch = source[i]!;
		if (quote) {
			current += ch;
			if (ch === '\\' && i + 1 < source.length) {
				current += source[++i]!;
			} else if (ch === quote) {
				quote = null;
			}
			continue;
		}
		if (ch === '"' || ch === "'" || ch === '`') {
			quote = ch;
			current += ch;
		} else if (ch === '(' || ch === '[' || ch === '{') {
			depth++;
			current += ch;
		} else if (ch === ')' || ch === ']' || ch === '}') {
			depth = Math.max(0, depth - 1);
			current += ch;
		} else if (ch === ';' && depth === 0) {
			if (current.trim()) out.push(current.trim());
			current = '';
		} else {
			current += ch;
		}
	}
	if (current.trim()) out.push(current.trim());
	return out;
}

function findAssignmentEquals(stmt: string): number {
	for (let i = 0; i < stmt.length; i++) {
		const ch = stmt[i]!;
		if (ch === '=') {
			const prev = stmt[i - 1];
			const next = stmt[i + 1];
			if (prev !== '=' && prev !== '!' && prev !== '<' && prev !== '>' && next !== '=') {
				return i;
			}
		}
	}
	return -1;
}

export function sanitizeStateValue(value: unknown, depth = 0): unknown {
	if (depth > 5) return undefined;
	if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
	if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
	if (Array.isArray(value)) {
		return value.slice(0, 128).map(item => sanitizeStateValue(item, depth + 1));
	}
	if (typeof value === 'object') {
		const out: Record<string, unknown> = {};
		let count = 0;
		for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
			if (count >= 128) break;
			if (BLOCKED_KEYS.has(k) || k.length > 128) continue;
			const clean = sanitizeStateValue(v, depth + 1);
			if (clean !== undefined) {
				out[k] = clean;
				count++;
			}
		}
		return out;
	}
	return undefined;
}
