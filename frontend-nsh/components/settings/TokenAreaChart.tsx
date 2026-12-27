import {View, Text} from 'nsh';
import {each, css} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {Svg, svgOn, HtmlButton, svgClass, svgText} from '../../ui/html';
import SettingsAccessibleChart from './AccessibleChart';
import {useElementSize} from '../../lib/vueuse';
import {computed, ref} from '../../lib/vue';
import {formatTokens, ANALYTICS_COLORS} from '../../utils/analytics';
import {niceTicks} from '../../../frontend/utils/chartScale';
import type {ComponentProps} from '../../lib/vue';

export interface TokenAreaRow {
	day: string;
	input: number;
	output: number;
	reasoning: number;
}

export default function SettingsTokenAreaChart(
	props: {
		data: TokenAreaRow[];
		categories: Record<'input' | 'output' | 'reasoning', {name: string; color: string}>;
		title?: string;
	} & ComponentProps
) {
	const chartTitle = computed(() => props.title || 'Token usage over time');
	const tableColumns = computed(() => [
		{key: 'day', label: 'Date', align: 'left' as const},
		{key: 'input', label: props.categories.input?.name ?? 'Input', align: 'right' as const},
		{key: 'output', label: props.categories.output?.name ?? 'Output', align: 'right' as const},
		{key: 'reasoning', label: props.categories.reasoning?.name ?? 'Reasoning', align: 'right' as const},
	]);
	const tableRows = computed(() =>
		props.data.map(row => ({
			day: row.day,
			input: formatTokens(row.input),
			output: formatTokens(row.output),
			reasoning: formatTokens(row.reasoning),
		}))
	);

	const SERIES_DASH: Record<'input' | 'output' | 'reasoning', string | undefined> = {
		input: undefined,
		output: '6 3',
		reasoning: '2 3',
	};

	const chartRef = ref<HTMLElement | null>(null);
	const {width: measuredWidth} = useElementSize(chartRef);
	const chartWidth = computed(() => Math.max(320, Math.round(measuredWidth.value || 520)));
	const chartHeight = 200;
	const padding = {top: 10, right: 12, bottom: 26, left: 48};
	const plotWidth = computed(() => Math.max(1, chartWidth.value - padding.left - padding.right));
	const plotHeight = chartHeight - padding.top - padding.bottom;

	const disabledKeys = ref(new Set<string>());
	function toggleSeries(key: string) {
		const next = new Set(disabledKeys.value);
		if (next.has(key)) next.delete(key);
		else if (next.size < 2) next.add(key);
		disabledKeys.value = next;
	}

	const seriesKeys = computed(() =>
		(['input', 'output', 'reasoning'] as const).map(key => ({
			key,
			name: props.categories[key]?.name ?? key,
			color: props.categories[key]?.color ?? ANALYTICS_COLORS[0],
		}))
	);

	const activeKeys = computed(() => seriesKeys.value.filter(s => !disabledKeys.value.has(s.key)));

	const maxTotal = computed(() => {
		let max = 0;
		for (const row of props.data) {
			let sum = 0;
			for (const s of activeKeys.value) sum += row[s.key] || 0;
			if (sum > max) max = sum;
		}
		return max;
	});

	const rawTicks = computed(() => niceTicks(maxTotal.value));
	const yMax = computed(() => Math.max(1, rawTicks.value.at(-1) ?? 1));

	function xAt(index: number): number {
		if (props.data.length <= 1) return padding.left + plotWidth.value / 2;
		return padding.left + (index / (props.data.length - 1)) * plotWidth.value;
	}

	function yAt(value: number): number {
		return padding.top + plotHeight - (Math.max(0, value) / yMax.value) * plotHeight;
	}

	const yTicks = computed(() => rawTicks.value.map(value => ({value, y: yAt(value)})));

	const areaLayers = computed(() => {
		const rows = props.data;
		if (!rows.length) return [];
		const cumulative = rows.map(() => 0);
		return activeKeys.value.map(series => {
			const lower = [...cumulative];
			const upper = rows.map((row, i) => {
				cumulative[i] = (cumulative[i] ?? 0) + (row[series.key] || 0);
				return cumulative[i]!;
			});
			const topPts = upper.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`);
			const botPts = lower.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).reverse();
			const linePath = topPts.length === 1 ? `M ${topPts[0]} L ${topPts[0]}` : `M ${topPts.join(' L ')}`;
			const areaPath = topPts.length === 1 ? '' : `M ${topPts.join(' L ')} L ${botPts.join(' L ')} Z`;
			return {key: series.key, color: series.color, dashArray: SERIES_DASH[series.key], linePath, areaPath};
		});
	});

	const hoverSlots = computed(() => {
		const n = props.data.length;
		if (!n) return [];
		const step = Math.max(1, Math.ceil(n / 6));
		const slotW = plotWidth.value / n;
		return props.data.map((row, i) => {
			const cx = xAt(i);
			const summary = activeKeys.value.map(s => `${s.name} ${formatTokens(row[s.key] || 0)}`).join(', ');
			return {
				day: row.day,
				label: row.day.length > 10 ? row.day.slice(5) : row.day,
				ariaLabel: `${row.day}: ${summary}`,
				cx,
				x: n === 1 ? padding.left : Math.max(padding.left, cx - slotW / 2),
				width: n === 1 ? plotWidth.value : slotW,
				showLabel: i === 0 || i === n - 1 || i % step === 0,
			};
		});
	});

	const hovered = ref<{
		day: string;
		cx: number;
		tx: number;
		ty: number;
		points: Array<{key: string; name: string; color: string; value: number; y: number}>;
	} | null>(null);

	function onHover(event: MouseEvent, idx: number) {
		const row = props.data[idx];
		if (!row || !chartRef.value) return;
		const rect = chartRef.value.getBoundingClientRect();
		const relX = event.clientX - rect.left;
		const tx = relX + 220 > rect.width ? Math.max(8, relX - 220) : Math.min(rect.width - 216, relX + 12);
		const ty = Math.max(8, Math.min(chartHeight - 100, event.clientY - rect.top - 24));
		let acc = 0;
		const points = activeKeys.value.map(s => {
			const value = row[s.key] || 0;
			acc += value;
			return {key: s.key, name: s.name, color: s.color, value, y: yAt(acc)};
		});
		hovered.value = {day: row.day, cx: xAt(idx), tx, ty, points: points.reverse()};
	}

	function onFocus(idx: number) {
		const row = props.data[idx];
		if (!row) return;
		const cx = xAt(idx);
		const width = chartRef.value?.clientWidth || chartWidth.value;
		const tx = cx + 220 > width ? Math.max(8, cx - 220) : Math.min(width - 216, cx + 12);
		let acc = 0;
		const points = activeKeys.value.map(s => {
			const value = row[s.key] || 0;
			acc += value;
			return {key: s.key, name: s.name, color: s.color, value, y: yAt(acc)};
		});
		hovered.value = {day: row.day, cx, tx, ty: padding.top + 8, points: points.reverse()};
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
									`<text x="${padding.left - 8}" y="${tick.y + 4}" text-anchor="end"${svgClass('fill-current text-[11px] font-medium tabular-nums')}>${svgText(formatTokens(tick.value))}</text>`
							)
							.join('')}</g><g>${each(areaLayers.value)
							.map((layer: any) => `<path d="${layer.areaPath}" fill="${layer.color}" fill-opacity="0.22"></path>`)
							.join('')}${each(areaLayers.value)
							.map(
								(layer: any) =>
									`<path d="${layer.linePath}" fill="none" stroke="${layer.color}" stroke-dasharray="${layer.dashArray}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></path>`
							)
							.join('')}</g>${
							hovered.value
								? `<g><line x1="${hovered.value.cx}" x2="${hovered.value.cx}" y1="${padding.top}" y2="${chartHeight - padding.bottom}" stroke="currentColor" stroke-opacity="0.3"${svgClass('text-muted-foreground')}></line>${each(
										hovered.value.points
									)
										.map(
											(pt: any) =>
												`<circle cx="${hovered.value.cx}" cy="${pt.y}" r="4" fill="${pt.color}" stroke="var(--card)" stroke-width="2"></circle>`
										)
										.join('')}</g>`
								: ''
						}<g>${each(hoverSlots.value)
							.map(
								(slot: any, idx: number) =>
									`<rect x="${slot.x}" y="${padding.top}" width="${slot.width}" height="${plotHeight}" fill="transparent" tabindex="0" role="graphics-symbol" aria-label="${slot.ariaLabel}"${svgClass('cursor-pointer focus-visible:outline-none focus-visible:stroke-ring focus-visible:stroke-2')}${svgOn(
										{
											mousemove: ($event: any) => {
												onHover($event, idx);
											},
										}
									)}></rect>${slot.showLabel ? `<text x="${slot.cx}" y="${chartHeight - 6}" text-anchor="middle"${svgClass('fill-muted-foreground text-[11px] font-medium')}>${svgText(slot.label)}</text>` : ''}`
							)
							.join('')}</g></svg>`}
					/>
					<If when={hovered.value}>
						<View
							class={cx(
								'block pointer-events-none absolute z-20 w-52 rounded-lg border border-border bg-popover px-3 py-2.5 text-popover-foreground shadow-lg'
							)}
							style={css({left: `${hovered.value.tx}px`, top: `${hovered.value.ty}px`})}
						>
							<Text class='mb-1.5 text-xs font-semibold text-muted-foreground' web={{element: 'p'}}>
								{hovered.value.day}
							</Text>
							<View class='block space-y-1'>
								<Each of={each(hovered.value.points)} key={pt => pt.key}>
									{pt => (
										<View class='flex items-center justify-between gap-3 text-xs'>
											<View class='shrink min-w-auto flex items-center gap-1.5'>
												<View
													class='block h-2 w-2 shrink-0 rounded-full'
													accessibilityElementsHidden
													style={css({backgroundColor: pt().color})}
												/>
												<Text class='shrink min-w-auto text-muted-foreground'>{pt().name}</Text>
											</View>
											<Text class='shrink min-w-auto font-medium tabular-nums whitespace-nowrap'>{formatTokens(pt().value)}</Text>
										</View>
									)}
								</Each>
							</View>
						</View>
					</If>
					<View class='mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1'>
						<Each of={each(seriesKeys.value)} key={item => item.key}>
							{item => (
								<HtmlButton
									class={cx(
										'shrink min-w-auto flex items-center gap-1.5 rounded px-1 py-0.5 text-xs transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
										disabledKeys.value.has(item().key) ? 'opacity-35' : 'opacity-100'
									)}
									type='button'
									onClick={() => {
										toggleSeries(item().key);
									}}
									accessibilityState={{pressed: !disabledKeys.value.has(item().key)}}
								>
									<View class='block h-2 w-2 shrink-0 rounded-full' accessibilityElementsHidden style={css({backgroundColor: item().color})} />
									<Text class='shrink min-w-auto text-muted-foreground'>{item().name}</Text>
								</HtmlButton>
							)}
						</Each>
					</View>
				</View>
			)}
		</SettingsAccessibleChart>
	);
}
