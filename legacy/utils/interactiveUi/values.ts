export function asEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
	return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function asNumber(value: unknown, fallback: number): number {
	if (typeof value === 'number' && Number.isFinite(value)) return value;
	if (typeof value === 'string' && value.trim() !== '') {
		const n = Number(value);
		if (Number.isFinite(n)) return n;
	}
	return fallback;
}

export function asBoolean(value: unknown, fallback = false): boolean {
	if (typeof value === 'boolean') return value;
	if (value === 'true') return true;
	if (value === 'false') return false;
	return fallback;
}

export function asString(value: unknown, fallback = ''): string {
	if (typeof value === 'string') return value;
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	return fallback;
}

export function isTruthy(value: unknown): boolean {
	if (value === null || value === undefined || value === false || value === 0 || value === '' || value === 'false' || value === '0') {
		return false;
	}
	if (typeof value === 'number' && Number.isNaN(value)) return false;
	return Boolean(value);
}

export interface UiOption {
	value: string;
	label: string;
	description?: string;
}

export function normalizeOptions(raw: unknown): UiOption[] {
	if (!Array.isArray(raw)) return [];
	const out: UiOption[] = [];
	for (const item of raw) {
		if (typeof item === 'string' || typeof item === 'number') {
			const s = String(item);
			if (s) out.push({value: s, label: s});
		} else if (item && typeof item === 'object' && !Array.isArray(item)) {
			const rec = item as Record<string, unknown>;
			const value = asString(rec.value) || asString(rec.id);
			if (!value) continue;
			const label = asString(rec.label) || asString(rec.title) || value;
			const description = asString(rec.description) || undefined;
			out.push(description ? {value, label, description} : {value, label});
		}
	}
	return out;
}

export interface QuizQuestion {
	question: string;
	options: string[];
	answer: number;
	hint?: string;
	explanation?: string;
}

export function quizQuestion(raw: unknown): QuizQuestion | null {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const rec = raw as Record<string, unknown>;
	const question = asString(rec.question);
	const all = Array.isArray(rec.options) ? rec.options.map(o => asString(o).trim()) : [];
	const rawAnswer = rec.answer;
	const answerAt = typeof rawAnswer === 'string' ? all.indexOf(rawAnswer.trim()) : typeof rawAnswer === 'number' && Number.isInteger(rawAnswer) ? rawAnswer : -1;
	if (!question || !all[answerAt]) return null;
	const options = all.filter(Boolean);
	const hint = asString(rec.hint) || undefined;
	const explanation = asString(rec.explanation) || undefined;
	return {question, options, answer: all.slice(0, answerAt).filter(Boolean).length, hint, explanation};
}

export function autoStateKey(prefix: string, path: string): string {
	return `_${prefix}_${path.replace(/[^A-Za-z0-9_]/g, '_')}`.slice(0, 128);
}

export function csvEscape(value: unknown): string {
	const raw = formatValue(value);
	const text = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
	if (/[",\r\n]/.test(text)) {
		return `"${text.replace(/"/g, '""')}"`;
	}
	return text;
}

export function buildCsv(headers: string[], rows: unknown[][]): string {
	const lines = [headers.map(csvEscape).join(',')];
	for (const row of rows) {
		lines.push(headers.map((_, i) => csvEscape(row[i])).join(','));
	}
	return lines.join('\r\n');
}

export type Translate = (key: string) => string;

export function formatValue(value: unknown, t?: Translate): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'boolean') return t ? t(value ? 'chat.interactive_ui.yes' : 'chat.interactive_ui.no') : String(value);
	if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
	if (typeof value === 'string') return value;
	if (Array.isArray(value)) return value.map(item => formatValue(item, t)).join(', ');
	try {
		return JSON.stringify(value);
	} catch {
		return '';
	}
}

export function boundValue(props: Record<string, unknown>, state: Record<string, unknown>): unknown {
	const bind = asString(props.bind);
	return bind && Object.hasOwn(state, bind) ? state[bind] : undefined;
}

function escapeCell(value: string): string {
	return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

export function tableToMarkdown(props: Record<string, unknown>, format: (value: unknown) => string = formatValue): string {
	const rawCols = Array.isArray(props.columns) ? props.columns : [];
	const rawRows = Array.isArray(props.rows) ? props.rows : [];
	if (rawCols.length === 0 && rawRows.length === 0) return '';

	const columns = rawCols.map((col, i) => {
		if (typeof col === 'string') return {key: col, label: col};
		if (col && typeof col === 'object') {
			const c = col as Record<string, unknown>;
			const key = asString(c.key, String(i));
			return {key, label: asString(c.label, key)};
		}
		return {key: String(i), label: String(i)};
	});

	if (columns.length === 0 && rawRows[0] && typeof rawRows[0] === 'object' && !Array.isArray(rawRows[0])) {
		for (const key of Object.keys(rawRows[0] as Record<string, unknown>)) {
			columns.push({key, label: key});
		}
	}

	if (columns.length === 0) return '';

	const header = `| ${columns.map(c => escapeCell(c.label)).join(' | ')} |`;
	const sep = `| ${columns.map(() => '---').join(' | ')} |`;
	const lines = [header, sep];

	for (const row of rawRows) {
		if (Array.isArray(row)) {
			lines.push(`| ${columns.map((_, i) => escapeCell(format(row[i]))).join(' | ')} |`);
		} else if (row && typeof row === 'object') {
			const rec = row as Record<string, unknown>;
			lines.push(`| ${columns.map(c => escapeCell(format(Object.hasOwn(rec, c.key) ? rec[c.key] : ''))).join(' | ')} |`);
		}
	}
	return lines.join('\n');
}

export function slugifyFilename(name: string, fallback: string): string {
	const slug = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 64);
	return slug || fallback;
}
