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

export function formatValue(value: unknown): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'boolean') return value ? 'Yes' : 'No';
	if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
	if (typeof value === 'string') return value;
	if (Array.isArray(value)) return value.map(formatValue).join(', ');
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

export function tableToMarkdown(props: Record<string, unknown>): string {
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
			lines.push(`| ${columns.map((_, i) => escapeCell(formatValue(row[i]))).join(' | ')} |`);
		} else if (row && typeof row === 'object') {
			const rec = row as Record<string, unknown>;
			lines.push(`| ${columns.map(c => escapeCell(formatValue(Object.hasOwn(rec, c.key) ? rec[c.key] : ''))).join(' | ')} |`);
		}
	}
	return lines.join('\n');
}
