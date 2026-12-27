import {translateOr} from './translate';
import {useIconsStore} from '../stores/icons';
import {sanitizeSvg} from '../../frontend/utils/sanitizeSvg';
import type {AnalyticsDayModelRow, AnalyticsRow, ApiKeyAnalyticsRow} from '../../frontend/types/budgets';

export const ANALYTICS_COLORS = Array.from({length: 8}, (_, i) => `var(--viz-${i + 1})`);

export function dayRange(from: string, to: string): string[] {
	const days: string[] = [];
	const end = Date.parse(`${to}T00:00:00Z`);
	for (let t = Date.parse(`${from}T00:00:00Z`); t <= end; t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10));
	return days;
}

export function formatTokens(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
	return String(n);
}

export function formatNumber(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
	return n.toLocaleString();
}

export function tokenTotal(row: Pick<AnalyticsRow, 'input_tokens' | 'output_tokens' | 'reasoning_tokens'>): number {
	return row.input_tokens + row.output_tokens + row.reasoning_tokens;
}

export function apiKeyLabel(row: ApiKeyAnalyticsRow): string {
	if (!row.id) return translateOr('settings.analytics.unknown_api_key', 'Unknown key');
	return `${row.name ?? ''} •••• ${row.last_four ?? ''}`;
}

export function sparklinePath(values: number[]): string {
	if (values.length < 2) return '';
	const min = Math.min(...values);
	const max = Math.max(...values);
	const range = max - min || 1;
	const w = 64;
	const h = 24;
	const padding = 2;
	const points = values.map((v, i) => {
		const x = padding + (i / (values.length - 1)) * (w - padding * 2);
		const y = h - padding - ((v - min) / range) * (h - padding * 2);
		return `${x.toFixed(1)},${y.toFixed(1)}`;
	});
	return `M${points.join('L')}`;
}

export function modelIcon(row: AnalyticsRow | undefined) {
	if (row?.icon) return {type: 'png' as const, icon: row.icon};
	const icon = useIconsStore().getProviderIcon(row?.provider ?? undefined, row?.model_key ?? undefined);
	if (icon?.type === 'svg') return {...icon, icon: sanitizeSvg(icon.icon)};
	return icon;
}

export function stackedModelSeries(byModel: AnalyticsRow[], byDayModel: AnalyticsDayModelRow[], days: string[] = []) {
	const topNames = byModel.slice(0, 8).map(r => r.label);
	const topSet = new Set(topNames);
	const dayMap = new Map<string, Record<string, number | string>>(days.map(day => [day, {day}]));
	for (const row of byDayModel) {
		const bucket = topSet.has(row.model_name) ? row.model_name : 'Other';
		const entry = dayMap.get(row.day) ?? {day: row.day};
		entry[bucket] = ((entry[bucket] as number) || 0) + Number(row.cost_total);
		dayMap.set(row.day, entry);
	}
	const categories: Record<string, {name: string; color: string}> = {};
	topNames.forEach((name, i) => {
		categories[name] = {name, color: ANALYTICS_COLORS[i % ANALYTICS_COLORS.length]};
	});
	if (byDayModel.some(r => !topSet.has(r.model_name))) categories['Other'] = {name: 'Other', color: '#6b7280'};
	return {data: Array.from(dayMap.values()), categories};
}
