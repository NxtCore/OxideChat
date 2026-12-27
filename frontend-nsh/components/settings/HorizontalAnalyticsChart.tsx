import {View, Text} from 'nsh';
import {cx} from '../../lib/utils';
import {css, each} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {Svg, svgOn, svgClass, svgText} from '../../ui/html';
import SettingsAccessibleChart from './AccessibleChart';
import {useElementSize} from '../../lib/vueuse';
import {computed, ref} from '../../lib/vue';
import {niceTicks} from '../../../frontend/utils/chartScale';
import type {ComponentProps} from '../../lib/vue';

type ChartInputRow = {
	label: string;
	value: number;
};

type ChartRow = ChartInputRow & {
	y: number;
	width: number;
	height: number;
};

type HoveredRow = ChartRow & {
	x: number;
	y: number;
};

export default function SettingsHorizontalAnalyticsChart(
	props: {
		rows: ChartInputRow[];
		valueLabel: string;
		color?: string;
		formatValue: (value: number) => string;
		title?: string;
	} & ComponentProps
) {
	const chartTitle = computed(() => props.title || props.valueLabel);
	const tableColumns = computed(() => [
		{key: 'label', label: 'Item', align: 'left' as const},
		{key: 'value', label: props.valueLabel, align: 'right' as const},
	]);
	const tableRows = computed(() => props.rows.map(row => ({label: row.label, value: props.formatValue(row.value)})));

	const chartRef = ref<HTMLElement | null>(null);
	const hoveredRow = ref<HoveredRow | null>(null);

	const {width: measuredWidth} = useElementSize(chartRef);
	const chartWidth = computed(() => Math.round(measuredWidth.value) || 1000);
	const rowHeight = 28;
	const rowGap = 12;
	const chartPadding = computed(() => ({
		top: 10,
		right: 32,
		bottom: 34,
		left: Math.min(170, Math.round(chartWidth.value * 0.3)),
	}));

	const color = computed(() => props.color ?? 'var(--primary)');
	const chartHeight = computed(() => chartPadding.value.top + chartPadding.value.bottom + props.rows.length * rowHeight + Math.max(0, props.rows.length - 1) * rowGap);
	const plotWidth = computed(() => chartWidth.value - chartPadding.value.left - chartPadding.value.right);
	const xTickValues = computed(() => niceTicks(Math.max(0, ...props.rows.map(row => row.value))));
	const maxValue = computed(() => xTickValues.value[xTickValues.value.length - 1] ?? 1);

	const chartRows = computed<ChartRow[]>(() =>
		props.rows.map((row, index) => ({
			...row,
			y: chartPadding.value.top + index * (rowHeight + rowGap),
			width: Math.max(2, (row.value / maxValue.value) * plotWidth.value),
			height: rowHeight,
		}))
	);

	const xTicks = computed(() => xTickValues.value.map(value => ({value, x: chartPadding.value.left + (value / maxValue.value) * plotWidth.value})));

	function setHoveredRow(event: MouseEvent | FocusEvent, row: ChartRow) {
		if (!(event instanceof MouseEvent) || !chartRef.value) {
			hoveredRow.value = {...row, x: 16, y: 16};
			return;
		}
		const bounds = chartRef.value.getBoundingClientRect();
		const tooltipWidth = 250;
		const x = Math.min(event.clientX - bounds.left + 14, Math.max(14, bounds.width - tooltipWidth));
		const y = Math.max(8, event.clientY - bounds.top - 82);
		hoveredRow.value = {...row, x, y};
	}

	function trimLabel(label: string): string {
		const max = Math.max(6, Math.floor((chartPadding.value.left - 12) / 7));
		return label.length > max ? `${label.slice(0, max - 2)}...` : label;
	}

	function formatValue(value: number): string {
		return props.formatValue(value);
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
						class='w-full overflow-visible'
						role='group'
						onMouseLeave={() => {
							hoveredRow.value = null;
						}}
						style={css({height: `${chartHeight.value}px`})}
						markup={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${`0 0 ${chartWidth.value} ${chartHeight.value}`}"><g${svgClass('text-muted-foreground')}>${each(
							xTicks.value
						)
							.map(
								(tick: any) =>
									`<line x1="${tick.x}" x2="${tick.x}" y1="${chartPadding.value.top}" y2="${chartHeight.value - chartPadding.value.bottom}" stroke="currentColor" stroke-opacity="0.14"></line>`
							)
							.join('')}${each(xTicks.value)
							.map(
								(tick: any) =>
									`<text x="${tick.x}" y="${chartHeight.value - 12}" text-anchor="middle"${svgClass('fill-current text-[12px] font-medium')}>${svgText(formatValue(tick.value))}</text>`
							)
							.join('')}</g><g>${each(chartRows.value)
							.map(
								(row: any) =>
									`<text x="${chartPadding.value.left - 12}" y="${row.y + row.height / 2 + 4}" text-anchor="end"${svgClass('fill-muted-foreground text-[12px] font-medium')}>${svgText(trimLabel(row.label))}</text><rect x="${chartPadding.value.left}" y="${row.y}" width="${row.width}" height="${row.height}" fill="${color.value}" rx="4" tabindex="0" role="graphics-symbol" aria-label="${`${row.label}: ${formatValue(row.value)}`}"${svgClass('cursor-pointer transition-opacity focus-visible:outline-none focus-visible:stroke-ring focus-visible:stroke-2')}${svgClass(hoveredRow.value && hoveredRow.value.label !== row.label ? 'opacity-55' : 'opacity-100')}${svgOn(
										{
											mousemove: ($event: any) => {
												setHoveredRow($event, row);
											},
										}
									)}></rect>`
							)
							.join('')}</g></svg>`}
					/>
					<If when={hoveredRow.value}>
						<View
							class={cx(
								'block pointer-events-none absolute z-20 min-w-56 rounded-lg border border-border bg-popover px-4 py-3 text-popover-foreground shadow-lg'
							)}
							style={css({left: `${hoveredRow.value.x}px`, top: `${hoveredRow.value.y}px`})}
						>
							<Text class='mb-2 truncate text-sm font-semibold text-muted-foreground' web={{element: 'p'}}>
								{hoveredRow.value.label}
							</Text>
							<View class='flex items-center justify-between gap-6 text-sm'>
								<View class='shrink min-w-auto flex items-center gap-2'>
									<View class='block h-2 w-2 shrink-0 rounded-full' accessibilityElementsHidden style={css({backgroundColor: color.value})} />
									<Text class='shrink min-w-auto font-medium'>{props.valueLabel}</Text>
								</View>
								<Text class='shrink min-w-auto font-bold'>{formatValue(hoveredRow.value.value)}</Text>
							</View>
						</View>
					</If>
				</View>
			)}
		</SettingsAccessibleChart>
	);
}
