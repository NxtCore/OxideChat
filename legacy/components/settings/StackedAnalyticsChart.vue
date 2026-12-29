<template>
	<SettingsAccessibleChart v-slot="{titleId}" :title="chartTitle" :columns="tableColumns" :rows="tableRows">
		<div ref="chartRef" class="relative">
			<div v-if="data.length > 1" class="mb-2 flex justify-end">
				<div class="flex rounded-md border border-border p-0.5">
					<button
						v-for="option in modes"
						:key="option.value"
						type="button"
						class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						:class="mode === option.value ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground'"
						:title="option.label"
						:aria-label="option.label"
						:aria-pressed="mode === option.value"
						:data-testid="`chart-mode-${option.value}`"
						@click="mode = option.value"
					>
						<component :is="option.icon" class="h-3.5 w-3.5" aria-hidden="true" />
					</button>
				</div>
			</div>
			<svg
				:viewBox="`0 0 ${chartWidth} ${chartHeight}`"
				class="h-[280px] w-full overflow-visible"
				role="group"
				:aria-labelledby="titleId"
				@mouseleave="hoveredBar = null"
			>
				<g class="text-muted-foreground">
					<line
						v-for="tick in yTicks"
						:key="tick.value"
						:x1="chartPadding.left"
						:x2="chartWidth - chartPadding.right"
						:y1="tick.y"
						:y2="tick.y"
						stroke="currentColor"
						stroke-opacity="0.14"
					/>
					<text
						v-for="tick in yTicks"
						:key="`label-${tick.value}`"
						:x="chartPadding.left - 10"
						:y="tick.y + 4"
						text-anchor="end"
						class="fill-current text-[12px] font-medium"
					>
						{{ formatValue(tick.value) }}
					</text>
				</g>

				<g v-if="showLines">
					<path
						v-for="line in chartLines"
						:key="line.key"
						:d="line.d"
						:stroke="line.color"
						:stroke-dasharray="line.dashArray"
						fill="none"
						stroke-width="2"
						stroke-linejoin="round"
						stroke-linecap="round"
					/>
				</g>

				<g>
					<template v-for="bar in chartBars" :key="bar.day">
						<template v-if="showLines">
							<template v-if="hoveredBar?.day === bar.day">
								<line
									:x1="bar.x + bar.width / 2"
									:x2="bar.x + bar.width / 2"
									:y1="chartPadding.top"
									:y2="chartHeight - chartPadding.bottom"
									stroke="currentColor"
									stroke-opacity="0.3"
									class="text-muted-foreground"
								/>
								<circle
									v-for="segment in bar.segments"
									:key="`dot-${segment.key}`"
									:cx="bar.x + bar.width / 2"
									:cy="segment.lineY"
									r="5"
									:fill="segment.color"
									stroke="var(--card)"
									stroke-width="2"
								/>
							</template>
						</template>
						<path
							v-else
							v-for="segment in bar.segments"
							:key="`${bar.day}-${segment.key}`"
							:d="segment.d"
							:fill="segment.color"
							class="transition-opacity"
							:class="hoveredBar && hoveredBar.day !== bar.day ? 'opacity-35' : 'opacity-100'"
						/>
						<rect
							:x="bar.slotX"
							:y="chartPadding.top"
							:width="bar.slotWidth"
							:height="plotHeight"
							fill="transparent"
							tabindex="0"
							role="graphics-symbol"
							:aria-label="bar.ariaLabel"
							class="cursor-pointer focus-visible:outline-none focus-visible:stroke-ring focus-visible:stroke-2"
							@mousemove="setHoveredBar($event, bar)"
							@focus="setHoveredBarFocus(bar)"
							@blur="hoveredBar = null"
						/>
						<text
							v-if="bar.showLabel"
							:x="bar.x + bar.width / 2"
							:y="chartHeight - 12"
							text-anchor="middle"
							class="fill-muted-foreground text-[12px] font-medium"
						>
							{{ formatDay(bar.day) }}
						</text>
					</template>
				</g>
			</svg>

			<div
				v-if="hoveredBar"
				class="pointer-events-none absolute z-20 w-64 rounded-lg border border-border bg-popover px-4 py-3 text-popover-foreground shadow-lg"
				:style="{left: `${hoveredBar.x}px`, top: `${hoveredBar.y}px`}"
			>
				<p class="mb-2.5 text-sm font-semibold text-muted-foreground">{{ formatDay(hoveredBar.day, true) }}</p>
				<div class="space-y-1.5">
					<div
						v-for="segment in hoveredBarSortedSegments"
						:key="segment.key"
						class="flex items-center justify-between gap-6 text-sm"
					>
						<div class="flex min-w-0 items-center gap-2">
							<span class="h-2 w-2 shrink-0 rounded-full" :style="{backgroundColor: segment.color}" aria-hidden="true" />
							<span class="truncate text-muted-foreground">{{ segment.name }}</span>
						</div>
						<span class="shrink-0 font-medium tabular-nums">{{ formatValue(segment.value) }}</span>
					</div>
				</div>
				<div class="mt-2.5 flex items-center justify-between border-t border-border pt-2.5 text-sm">
					<span class="font-medium text-foreground">{{ store.getTranslation('settings.analytics.total') }}</span>
					<span class="font-bold tabular-nums">{{ formatValue(hoveredBar.total) }}</span>
				</div>
			</div>

			<div class="mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
				<button
					v-for="item in legendItems"
					:key="item.key"
					type="button"
					:aria-pressed="item.enabled"
					class="flex min-w-0 items-center gap-2 rounded px-1 py-0.5 text-xs transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
					:class="item.enabled ? 'opacity-100' : 'opacity-35'"
					@click="toggleKey(item.key)"
				>
					<span class="h-2.5 w-2.5 shrink-0 rounded-full" :style="{backgroundColor: item.color}" aria-hidden="true" />
					<span class="truncate text-muted-foreground">{{ item.name }}</span>
				</button>
			</div>
		</div>
	</SettingsAccessibleChart>
</template>

<script setup lang="ts">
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

import {useElementSize, useLocalStorage} from '@vueuse/core';
import {ChartColumn, ChartLine} from 'lucide-vue-next';
import {useMainStore} from '@/stores';

const store = useMainStore();

const props = defineProps<{
	data: ChartRow[];
	categories: Record<string, ChartCategory>;
	formatValue: (value: number) => string;
	title?: string;
}>();

const chartTitle = computed(() => props.title || store.getTranslation('settings.analytics.chart_breakdown'));
const LINE_DASHES = [undefined, '6 3', '2 3', '8 3 2 3', '4 4'];
const tableColumns = computed(() => [
	{key: 'day', label: store.getTranslation('settings.analytics.period'), align: 'left' as const},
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
	})),
);

function valueY(value: number): number {
	return chartHeight - chartPadding.value.bottom - (value / maxTotal.value) * plotHeight.value;
}

const hoveredBarSortedSegments = computed(() => {
	if (!hoveredBar.value) return [];
	return [...hoveredBar.value.segments].sort((a, b) => b.value - a.value);
});

const yTicks = computed(() =>
	yTickValues.value.map(value => ({value, y: chartHeight - chartPadding.value.bottom - (value / maxTotal.value) * plotHeight.value})).reverse(),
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
	return new Date(`${day}T00:00:00Z`).toLocaleDateString(store.base?.language ?? 'en', {month: 'short', day: 'numeric', year: year ? 'numeric' : undefined, timeZone: 'UTC'});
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

</script>
