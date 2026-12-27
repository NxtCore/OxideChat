import {View, Text} from 'nsh';
import {each, unref, Dynamic, css} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlButton, Svg, svgOn, svgClass, svgText} from '../../ui/html';
import SettingsAccessibleChart from './AccessibleChart';
import {useElementSize, useLocalStorage} from '../../lib/vueuse';
import {ChartColumn, ChartLine} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {computed, ref, watch} from '../../lib/vue';
import {translateOr} from '../../utils/translate';
import {niceTicks} from '../../../frontend/utils/chartScale';
import type {ComponentProps} from '../../lib/vue';

type ChartRow = Record<string, number | string>;

type ChartCategory = {
	name: string;
	color?: string | string[];
};

type ChartSegment = {
	day: string;
	key: string;
	name: string;
	value: number;
	color: string;
	y: number;
	height: number;
	d: string;
	lineY: number;
};

type HoveredBar = {
	day: string;
	segments: ChartSegment[];
	total: number;
	x: number;
	y: number;
};

export default function SettingsStackedAnalyticsChart(
	props: {
		data: ChartRow[];
		categories: Record<string, ChartCategory>;
		formatValue: (value: number) => string;
		title?: string;
	} & ComponentProps
) {
	const store = useMainStore();

	const chartTitle = computed(() => props.title || 'Analytics breakdown');
	const LINE_DASHES = [undefined, '6 3', '2 3', '8 3 2 3', '4 4'];
	const tableColumns = computed(() => [
		{key: 'day', label: 'Period', align: 'left' as const},
		...categoryKeys.value.map(key => ({
			key,
			label: props.categories[key]?.name ?? key,
			align: 'right' as const,
		})),
	]);
	const tableRows = computed(() =>
		props.data.map(row => {
			const out: Record<string, string | number> = {
				day: formatDay(String(row.day ?? row.label ?? ''), true),
			};
			for (const key of categoryKeys.value) {
				out[key] = props.formatValue(Number(row[key] ?? 0));
			}
			return out;
		})
	);

	const chartRef = ref<HTMLElement | null>(null);
	const disabledKeys = ref<string[]>([]);
	const hoveredBar = ref<HoveredBar | null>(null);
	const mode = useLocalStorage<'bars' | 'lines'>('analytics-chart-mode', 'bars');
	const showLines = computed(() => mode.value === 'lines' && props.data.length > 1);
	const modes = computed(() => [
		{value: 'bars' as const, icon: ChartColumn, label: translateOr('settings.analytics.chart_bars', 'Bars')},
		{value: 'lines' as const, icon: ChartLine, label: translateOr('settings.analytics.chart_lines', 'Lines')},
	]);

	const {width: measuredWidth} = useElementSize(chartRef);
	const chartWidth = computed(() => Math.round(measuredWidth.value) || 1000);
	const chartHeight = 280;
	const chartPadding = computed(() => ({
		top: 12,
		right: 16,
		bottom: 42,
		left: Math.max(...yTickValues.value.map(value => props.formatValue(value).length)) * 7 + 16,
	}));

	const categoryKeys = computed(() => Object.keys(props.categories));

	const enabledKeys = computed(() => {
		const disabled = new Set(disabledKeys.value);
		const keys = categoryKeys.value.filter(key => !disabled.has(key));
		return keys.length ? keys : categoryKeys.value;
	});

	const yTickValues = computed(() => {
		const max = props.data.reduce((currentMax, row) => {
			const values = enabledKeys.value.map(key => Number(row[key] ?? 0));
			return Math.max(currentMax, showLines.value ? Math.max(...values) : values.reduce((sum, value) => sum + value, 0));
		}, 0);
		return niceTicks(max);
	});

	const maxTotal = computed(() => yTickValues.value[yTickValues.value.length - 1] ?? 1);

	const plotHeight = computed(() => chartHeight - chartPadding.value.top - chartPadding.value.bottom);
	const plotWidth = computed(() => chartWidth.value - chartPadding.value.left - chartPadding.value.right);

	const chartBars = computed(() => {
		const count = Math.max(1, props.data.length);
		const slotWidth = plotWidth.value / count;
		const gap = Math.min(14, slotWidth * 0.18);
		const width = Math.min(24, Math.max(2, slotWidth - gap));
		const labelEvery = Math.ceil(count / Math.max(1, Math.floor(plotWidth.value / 64)));

		return props.data.map((row, index) => {
			let stackY = chartHeight - chartPadding.value.bottom;
			const slotX = chartPadding.value.left + index * slotWidth;
			const x = slotX + (slotWidth - width) / 2;
			const day = String(row.day ?? row.label ?? '');
			const segments = enabledKeys.value
				.map(key => {
					const value = Number(row[key] ?? 0);
					const height = value > 0 ? (value / maxTotal.value) * plotHeight.value : 0;
					stackY -= height;
					return {
						day,
						key,
						name: props.categories[key]?.name ?? key,
						value,
						color: categoryColor(props.categories[key]),
						y: stackY,
						height,
						d: '',
						lineY: valueY(value),
					};
				})
				.filter(segment => segment.height > 0);
			segments.forEach((segment, i) => {
				const height = i ? Math.max(1, segment.height - 2) : segment.height;
				const radius = i === segments.length - 1 ? Math.min(4, width / 2, height) : 0;
				segment.d = segmentPath(x, segment.y, width, height, radius);
			});

			const total = segments.reduce((sum, s) => sum + s.value, 0);
			return {
				day,
				ariaLabel: `${formatDay(day, true)}: ${props.formatValue(total)}`,
				x,
				width,
				slotX,
				slotWidth,
				segments,
				showLabel: index % labelEvery === 0,
			};
		});
	});

	const chartLines = computed(() =>
		enabledKeys.value.map((key, idx) => ({
			key,
			color: categoryColor(props.categories[key]),
			dashArray: LINE_DASHES[idx % LINE_DASHES.length],
			d: `M${chartBars.value.map((bar, i) => `${bar.x + bar.width / 2},${valueY(Number(props.data[i]?.[key] ?? 0))}`).join('L')}`,
		}))
	);

	function valueY(value: number): number {
		return chartHeight - chartPadding.value.bottom - (value / maxTotal.value) * plotHeight.value;
	}

	const hoveredBarSortedSegments = computed(() => {
		if (!hoveredBar.value) return [];
		return [...hoveredBar.value.segments].sort((a, b) => b.value - a.value);
	});

	const yTicks = computed(() =>
		yTickValues.value.map(value => ({value, y: chartHeight - chartPadding.value.bottom - (value / maxTotal.value) * plotHeight.value})).reverse()
	);

	const legendItems = computed(() => {
		const disabled = new Set(disabledKeys.value);
		return categoryKeys.value.map(key => ({
			key,
			name: props.categories[key]?.name ?? key,
			color: categoryColor(props.categories[key]),
			enabled: !disabled.has(key),
		}));
	});

	watch(categoryKeys, keys => {
		disabledKeys.value = disabledKeys.value.filter(key => keys.includes(key));
	});

	function categoryColor(category?: ChartCategory): string {
		const color = category?.color;
		if (Array.isArray(color)) return color[0] ?? '#6b7280';
		return color ?? '#6b7280';
	}

	function segmentPath(x: number, y: number, w: number, h: number, r: number): string {
		return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
	}

	function formatDay(day: string, year = false): string {
		if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
		return new Date(`${day}T00:00:00Z`).toLocaleDateString(store.base?.language ?? 'en', {
			month: 'short',
			day: 'numeric',
			year: year ? 'numeric' : undefined,
			timeZone: 'UTC',
		});
	}

	function setHoveredBar(event: MouseEvent, bar: {day: string; segments: ChartSegment[]; x: number; width: number}) {
		if (!chartRef.value) return;
		const bounds = chartRef.value.getBoundingClientRect();
		const tooltipWidth = 256;
		const tooltipHeight = 84 + bar.segments.length * 26;
		const cursorX = event.clientX - bounds.left;
		const x = Math.max(0, cursorX + 14 + tooltipWidth > bounds.width ? cursorX - 14 - tooltipWidth : cursorX + 14);
		const y = Math.max(0, Math.min(event.clientY - bounds.top - tooltipHeight / 2, bounds.height - tooltipHeight));
		const total = bar.segments.reduce((sum, s) => sum + s.value, 0);
		hoveredBar.value = {
			day: bar.day,
			segments: bar.segments,
			total,
			x,
			y,
		};
	}

	function setHoveredBarFocus(bar: {day: string; segments: ChartSegment[]; x: number; width: number}) {
		const total = bar.segments.reduce((sum, s) => sum + s.value, 0);
		hoveredBar.value = {
			day: bar.day,
			segments: bar.segments,
			total,
			x: bar.x + bar.width + 8,
			y: chartPadding.value.top,
		};
	}

	function toggleKey(key: string) {
		const disabled = new Set(disabledKeys.value);
		if (disabled.has(key)) {
			disabled.delete(key);
		} else {
			disabled.add(key);
		}
		if (disabled.size >= categoryKeys.value.length) {
			disabled.delete(key);
		}
		disabledKeys.value = Array.from(disabled);
		hoveredBar.value = null;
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
					<If when={props.data.length > 1}>
						<View class='mb-2 flex justify-end'>
							<View class='shrink min-w-auto flex rounded-md border border-border p-0.5'>
								<Each of={each(modes.value)} key={option => option.value}>
									{option => (
										<HtmlButton
											class={cx(
												'shrink inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
												unref(mode) === option().value ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground'
											)}
											type='button'
											accessibilityHint={option().label}
											accessibilityLabel={option().label}
											testID={`chart-mode-${option().value}`}
											onClick={() => {
												mode.value = option().value;
											}}
											accessibilityState={{pressed: unref(mode) === option().value}}
										>
											<Dynamic class='h-3.5 w-3.5' is={option().icon} accessibilityElementsHidden />
										</HtmlButton>
									)}
								</Each>
							</View>
						</View>
					</If>
					<Svg
						class='h-[280px] w-full overflow-visible'
						role='group'
						onMouseLeave={() => {
							hoveredBar.value = null;
						}}
						markup={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${`0 0 ${chartWidth.value} ${chartHeight}`}"><g${svgClass('text-muted-foreground')}>${each(
							yTicks.value
						)
							.map(
								(tick: any) =>
									`<line x1="${chartPadding.value.left}" x2="${chartWidth.value - chartPadding.value.right}" y1="${tick.y}" y2="${tick.y}" stroke="currentColor" stroke-opacity="0.14"></line>`
							)
							.join('')}${each(yTicks.value)
							.map(
								(tick: any) =>
									`<text x="${chartPadding.value.left - 10}" y="${tick.y + 4}" text-anchor="end"${svgClass('fill-current text-[12px] font-medium')}>${svgText(props.formatValue(tick.value))}</text>`
							)
							.join('')}</g>${
							showLines.value
								? `<g>${each(chartLines.value)
										.map(
											(line: any) =>
												`<path d="${line.d}" stroke="${line.color}" stroke-dasharray="${line.dashArray}" fill="none" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></path>`
										)
										.join('')}</g>`
								: ''
						}<g>${each(chartBars.value)
							.map(
								(bar: any) =>
									`${
										showLines.value
											? `${
													hoveredBar.value?.day === bar.day
														? `<line x1="${bar.x + bar.width / 2}" x2="${bar.x + bar.width / 2}" y1="${chartPadding.value.top}" y2="${chartHeight - chartPadding.value.bottom}" stroke="currentColor" stroke-opacity="0.3"${svgClass('text-muted-foreground')}></line>${each(
																bar.segments
															)
																.map(
																	(segment: any) =>
																		`<circle cx="${bar.x + bar.width / 2}" cy="${segment.lineY}" r="5" fill="${segment.color}" stroke="var(--card)" stroke-width="2"></circle>`
																)
																.join('')}`
														: ''
												}`
											: ''
									}${each(bar.segments)
										.map(
											(segment: any) =>
												`${!showLines.value ? `<path d="${segment.d}" fill="${segment.color}"${svgClass('transition-opacity')}${svgClass(hoveredBar.value && hoveredBar.value.day !== bar.day ? 'opacity-35' : 'opacity-100')}></path>` : ''}`
										)
										.join(
											''
										)}<rect x="${bar.slotX}" y="${chartPadding.value.top}" width="${bar.slotWidth}" height="${plotHeight.value}" fill="transparent" tabindex="0" role="graphics-symbol" aria-label="${bar.ariaLabel}"${svgClass('cursor-pointer focus-visible:outline-none focus-visible:stroke-ring focus-visible:stroke-2')}${svgOn(
										{
											mousemove: ($event: any) => {
												setHoveredBar($event, bar);
											},
										}
									)}></rect>${bar.showLabel ? `<text x="${bar.x + bar.width / 2}" y="${chartHeight - 12}" text-anchor="middle"${svgClass('fill-muted-foreground text-[12px] font-medium')}>${svgText(formatDay(bar.day))}</text>` : ''}`
							)
							.join('')}</g></svg>`}
					/>
					<If when={hoveredBar.value}>
						<View
							class={cx(
								'block pointer-events-none absolute z-20 w-64 rounded-lg border border-border bg-popover px-4 py-3 text-popover-foreground shadow-lg'
							)}
							style={css({left: `${hoveredBar.value.x}px`, top: `${hoveredBar.value.y}px`})}
						>
							<Text class='mb-2.5 text-sm font-semibold text-muted-foreground' web={{element: 'p'}}>
								{formatDay(hoveredBar.value.day, true)}
							</Text>
							<View class='block space-y-1.5'>
								<Each of={each(hoveredBarSortedSegments.value)} key={segment => segment.key}>
									{segment => (
										<View class='flex items-center justify-between gap-6 text-sm'>
											<View class='shrink flex min-w-0 items-center gap-2'>
												<View
													class='block h-2 w-2 shrink-0 rounded-full'
													accessibilityElementsHidden
													style={css({backgroundColor: segment().color})}
												/>
												<Text class='shrink truncate text-muted-foreground'>{segment().name}</Text>
											</View>
											<Text class='min-w-auto shrink-0 font-medium tabular-nums'>{props.formatValue(segment().value)}</Text>
										</View>
									)}
								</Each>
							</View>
							<View class='mt-2.5 flex items-center justify-between border-t border-border pt-2.5 text-sm'>
								<Text class='shrink min-w-auto font-medium text-foreground'>{store.getTranslation('settings.analytics.total')}</Text>
								<Text class='shrink min-w-auto font-bold tabular-nums'>{props.formatValue(hoveredBar.value.total)}</Text>
							</View>
						</View>
					</If>
					<View class='mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-2'>
						<Each of={each(legendItems.value)} key={item => item.key}>
							{item => (
								<HtmlButton
									class={cx(
										'shrink flex min-w-0 items-center gap-2 rounded px-1 py-0.5 text-xs transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
										item().enabled ? 'opacity-100' : 'opacity-35'
									)}
									type='button'
									onClick={() => {
										toggleKey(item().key);
									}}
									accessibilityState={{pressed: item().enabled}}
								>
									<View class='block h-2.5 w-2.5 shrink-0 rounded-full' accessibilityElementsHidden style={css({backgroundColor: item().color})} />
									<Text class='shrink truncate text-muted-foreground'>{item().name}</Text>
								</HtmlButton>
							)}
						</Each>
					</View>
				</View>
			)}
		</SettingsAccessibleChart>
	);
}
