import {useMainStore} from '../../stores';
import {View, Text} from 'nsh';
import {each} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {Svg, svgClass, svgText} from '../../ui/html';
import SettingsAccessibleChart, {chartPoint, ChartDetails} from './AccessibleChart';
import {useElementSize} from '../../lib/vueuse';
import {computed, ref} from '../../lib/vue';
import {formatNumber} from '../../utils/analytics';
import {niceTicks} from '../../../legacy/utils/chartScale';
import type {ComponentProps} from '../../lib/vue';

export interface RequestVolumeRow {
	label: string;
	requests: number;
}

export default function SettingsRequestVolumeBarChart(
	props: {
		data: RequestVolumeRow[];
		title?: string;
	} & ComponentProps
) {
	const store = useMainStore();
	const chartTitle = computed(() => props.title || store.getTranslation('settings.analytics.chart_requests'));
	const tableColumns = computed(() => [
		{key: 'label', label: store.getTranslation('settings.analytics.period'), align: 'left' as const},
		{key: 'requests', label: store.getTranslation('settings.analytics.requests'), align: 'right' as const},
	]);
	const tableRows = computed(() => props.data.map(row => ({label: row.label, requests: formatNumber(row.requests)})));

	const chartRef = ref<HTMLElement | null>(null);
	const {width: measuredWidth} = useElementSize(chartRef);
	const chartWidth = computed(() => Math.max(320, Math.round(measuredWidth.value || 520)));
	const chartHeight = 200;
	const padding = {top: 10, right: 12, bottom: 26, left: 48};
	const plotWidth = computed(() => Math.max(1, chartWidth.value - padding.left - padding.right));
	const plotHeight = chartHeight - padding.top - padding.bottom;

	const maxRequests = computed(() => Math.max(0, ...props.data.map(r => r.requests)));
	const rawTicks = computed(() => niceTicks(maxRequests.value));
	const yMax = computed(() => Math.max(1, rawTicks.value.at(-1) ?? 1));

	function yAt(value: number): number {
		return padding.top + plotHeight - (Math.max(0, value) / yMax.value) * plotHeight;
	}

	const yTicks = computed(() => rawTicks.value.map(value => ({value, y: yAt(value)})));

	function roundedTopRectPath(x: number, y: number, w: number, h: number, r: number): string {
		if (h <= 0 || w <= 0) return '';
		const radius = Math.min(r, w / 2, h);
		const bottom = y + h;
		return `M ${x} ${bottom} L ${x} ${y + radius} Q ${x} ${y} ${x + radius} ${y} L ${x + w - radius} ${y} Q ${x + w} ${y} ${x + w} ${y + radius} L ${x + w} ${bottom} Z`;
	}

	const bars = computed(() => {
		const n = props.data.length;
		if (!n) return [];
		const slotWidth = plotWidth.value / n;
		const barWidth = Math.min(44, Math.max(8, slotWidth * 0.6));
		const maxChars = Math.max(4, Math.floor((slotWidth - 4) / 6.5));
		const baseline = padding.top + plotHeight;

		return props.data.map((row, idx) => {
			const slotX = padding.left + idx * slotWidth;
			const cx = slotX + slotWidth / 2;
			const x = cx - barWidth / 2;
			const top = yAt(row.requests);
			const height = Math.max(0, baseline - top);
			const shortLabel = row.label.length > maxChars ? `${row.label.slice(0, Math.max(1, maxChars - 1))}…` : row.label;
			return {
				label: row.label,
				shortLabel,
				requests: row.requests,
				slotX,
				slotWidth,
				cx,
				path: roundedTopRectPath(x, top, barWidth, height, 4),
			};
		});
	});

	const hovered = ref<{idx: number; label: string; requests: number; tx: number; ty: number} | null>(null);

	function onHover(event: MouseEvent, idx: number) {
		const row = props.data[idx];
		if (!row || !chartRef.value) return;
		const rect = chartRef.value.getBoundingClientRect();
		const relX = event.clientX - rect.left;
		const tx = relX + 204 > rect.width ? Math.max(8, relX - 204) : Math.min(rect.width - 200, relX + 12);
		const ty = Math.max(8, Math.min(chartHeight - 64, event.clientY - rect.top - 24));
		hovered.value = {idx, label: row.label, requests: row.requests, tx, ty};
	}

	function onFocus(idx: number) {
		const row = props.data[idx];
		const bar = bars.value[idx];
		if (!row || !bar) return;
		const width = chartRef.value?.clientWidth || chartWidth.value;
		const tx = bar.cx + 204 > width ? Math.max(8, bar.cx - 204) : Math.min(width - 200, bar.cx + 12);
		hovered.value = {idx, label: row.label, requests: row.requests, tx, ty: padding.top + 8};
	}

	return (
		<SettingsAccessibleChart title={chartTitle.value} columns={tableColumns.value} rows={tableRows.value}>
			{(slot: any) => (
				<View
					class='block relative'
					ref={(el: any) => {
						chartRef.value = dom(el);
					}}
				>
					<Svg
						testID='request-chart'
						class='h-[200px] w-full overflow-visible'
						role='group'
						onMouseLeave={() => {
							hovered.value = null;
						}}
						markup={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${`0 0 ${chartWidth.value} ${chartHeight}`}"><g${svgClass('text-muted-foreground')}>${each(
							yTicks.value
						)
							.map(
								(tick: any) =>
									`<line x1="${padding.left}" x2="${chartWidth.value - padding.right}" y1="${tick.y}" y2="${tick.y}" stroke="currentColor" stroke-opacity="0.14"></line>`
							)
							.join('')}${each(yTicks.value)
							.map(
								(tick: any) =>
									`<text x="${padding.left - 8}" y="${tick.y + 4}" text-anchor="end"${svgClass('fill-current text-[11px] font-medium tabular-nums')}>${svgText(formatNumber(tick.value))}</text>`
							)
							.join('')}</g><g>${each(bars.value)
							.map(
								(bar: any, idx: number) =>
									`<path d="${bar.path}" fill="var(--chart-1)"${svgClass('transition-opacity')}${svgClass(hovered.value && hovered.value.idx !== idx ? 'opacity-35' : 'opacity-100')}></path><rect x="${bar.slotX}" y="${padding.top}" width="${bar.slotWidth}" height="${plotHeight}" fill="transparent" tabindex="0" role="graphics-symbol" aria-label="${svgText(`${bar.label}: ${formatNumber(bar.requests)}`)}"${svgClass('cursor-pointer focus-visible:outline-none focus-visible:stroke-ring focus-visible:stroke-2')}${chartPoint(
										hovered.value?.idx === idx,
										event => onHover(event, idx),
										() => (hovered.value = null)
									)}></rect><text x="${bar.cx}" y="${chartHeight - 6}" text-anchor="middle"${svgClass('fill-muted-foreground text-[11px] font-medium')}>${svgText(bar.shortLabel)}</text>`
							)
							.join('')}</g></svg>`}
					/>
					<If when={hovered.value}>
						<ChartDetails class='w-48 px-3 py-2' x={hovered.value.tx} y={hovered.value.ty}>
							<Text class='truncate text-xs font-semibold text-muted-foreground' web={{element: 'p'}}>
								{hovered.value.label}
							</Text>
							<Text class='mt-0.5 text-sm font-bold tabular-nums text-foreground whitespace-nowrap' web={{element: 'p'}}>
								{formatNumber(hovered.value.requests)}
							</Text>
						</ChartDetails>
					</If>
				</View>
			)}
		</SettingsAccessibleChart>
	);
}
