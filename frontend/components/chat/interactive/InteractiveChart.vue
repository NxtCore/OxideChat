<template>
	<div ref="chartRef" class="relative rounded-lg border border-border bg-card p-3.5" data-testid="interactive-chart">
		<div v-if="title || (rows.length > 0 && series.length > 0)" class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
			<p v-if="title" class="min-w-0 truncate text-sm font-semibold text-foreground">{{ title }}</p>
			<div v-if="rows.length > 0 && series.length > 0" class="ml-auto flex items-center gap-1">
				<div v-if="switcherOptions.length > 1" class="mr-1 inline-flex items-center gap-0.5 rounded-md bg-muted p-0.5">
					<button
						v-for="opt in switcherOptions"
						:key="opt.type"
						type="button"
						class="flex h-6 w-6 items-center justify-center rounded transition-colors"
						:class="chartType === opt.type ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
						:title="opt.label"
						:aria-label="opt.label"
						:data-testid="`interactive-chart-type-${opt.type}`"
						@click="setChartType(opt.type)"
					>
						<component :is="opt.icon" class="h-3.5 w-3.5" />
					</button>
				</div>
				<ShadButton
					type="button"
					variant="ghost"
					size="icon"
					class="h-7 w-7"
					:title="store.getTranslation('chat.interactive_ui.download_csv')"
					:aria-label="store.getTranslation('chat.interactive_ui.download_csv')"
					data-testid="interactive-chart-csv"
					@click="exportCsv"
				>
					<Download class="h-3.5 w-3.5" />
				</ShadButton>
				<ShadButton
					v-if="chartType !== 'horizontal'"
					type="button"
					variant="ghost"
					size="icon"
					class="h-7 w-7"
					:title="store.getTranslation('chat.interactive_ui.download_png')"
					:aria-label="store.getTranslation('chat.interactive_ui.download_png')"
					data-testid="interactive-chart-png"
					@click="exportPng"
				>
					<ImageDown class="h-3.5 w-3.5" />
				</ShadButton>
				<ShadButton
					v-if="!expanded"
					type="button"
					variant="ghost"
					size="icon"
					class="h-7 w-7"
					:title="store.getTranslation('chat.interactive_ui.expand')"
					:aria-label="store.getTranslation('chat.interactive_ui.expand')"
					data-testid="interactive-chart-expand"
					@click="isExpanded = true"
				>
					<Maximize2 class="h-3.5 w-3.5" />
				</ShadButton>
			</div>
		</div>

		<div v-if="rows.length === 0 || series.length === 0" class="py-6 text-center text-xs text-muted-foreground">
			{{ store.getTranslation('chat.interactive_ui.no_data') }}
		</div>

		<div v-else-if="chartType === 'horizontal'" class="space-y-2.5">
			<div v-for="(item, idx) in horizontalRows" :key="`${item.label}-${idx}`" class="space-y-1">
				<div class="flex items-center justify-between gap-2 text-xs">
					<span class="truncate font-medium text-foreground">{{ item.label }}</span>
					<span class="shrink-0 tabular-nums" :class="item.value < 0 ? 'text-destructive' : 'text-muted-foreground'">{{ formatVal(item.value) }}</span>
				</div>
				<div class="h-2.5 w-full overflow-hidden rounded-full bg-muted">
					<div class="h-full rounded-full transition-all duration-200" :style="{width: `${item.pct}%`, backgroundColor: item.color}" />
				</div>
			</div>
		</div>

		<template v-else-if="chartType === 'donut' || chartType === 'pie'">
			<div v-if="allSlices.length === 0" class="py-6 text-center text-xs text-muted-foreground">
				{{ store.getTranslation('chat.interactive_ui.no_data') }}
			</div>
			<div v-else class="flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
				<svg
					ref="svgRef"
					:viewBox="`0 0 ${radialSize} ${radialSize}`"
					:style="{width: `${radialSize}px`, height: `${radialSize}px`}"
					class="shrink-0 overflow-visible"
					role="img"
					:aria-label="title || undefined"
					@mouseleave="hoveredSlice = null"
				>
					<g v-if="pieArcs.length === 1">
						<circle
							v-if="chartType === 'pie'"
							:cx="radialCenter"
							:cy="radialCenter"
							:r="radialOuter"
							:fill="pieArcs[0]!.color"
							tabindex="0"
							class="cursor-pointer transition-opacity focus:outline-none"
							@mousemove="onSliceHover($event, pieArcs[0]!)"
							@focus="onSliceFocus(pieArcs[0]!)"
							@blur="hoveredSlice = null"
						/>
						<circle
							v-else
							:cx="radialCenter"
							:cy="radialCenter"
							:r="(radialOuter + radialInner) / 2"
							fill="none"
							:stroke="pieArcs[0]!.color"
							:stroke-width="radialOuter - radialInner"
							tabindex="0"
							class="cursor-pointer transition-opacity focus:outline-none"
							@mousemove="onSliceHover($event, pieArcs[0]!)"
							@focus="onSliceFocus(pieArcs[0]!)"
							@blur="hoveredSlice = null"
						/>
					</g>
					<g v-else>
						<path
							v-for="slice in pieArcs"
							:key="slice.idx"
							:d="slice.path"
							:fill="slice.color"
							stroke="var(--card)"
							stroke-width="1.5"
							tabindex="0"
							class="cursor-pointer transition-opacity focus:outline-none"
							:class="hoveredSlice && hoveredSlice.idx !== slice.idx ? 'opacity-40' : 'opacity-100'"
							@mousemove="onSliceHover($event, slice)"
							@focus="onSliceFocus(slice)"
							@blur="hoveredSlice = null"
						/>
					</g>
					<g v-if="chartType === 'donut'" class="pointer-events-none">
						<text
							:x="radialCenter"
							:y="radialCenter - 3"
							text-anchor="middle"
							class="fill-foreground text-base font-semibold tabular-nums"
						>
							{{ formatVal(sliceTotal) }}
						</text>
						<text :x="radialCenter" :y="radialCenter + 14" text-anchor="middle" class="fill-muted-foreground text-[11px]">
							{{ store.getTranslation('chat.interactive_ui.total') }}
						</text>
					</g>
				</svg>

				<div class="flex max-h-[220px] min-w-0 flex-col gap-1.5 overflow-y-auto">
					<button
						v-for="slice in allSlices"
						:key="slice.idx"
						type="button"
						class="flex items-center justify-between gap-3 rounded-md px-2 py-1 text-left text-xs transition-opacity hover:bg-muted/50"
						:class="disabledSlices.has(slice.idx) ? 'opacity-35' : 'opacity-100'"
						@click="toggleSlice(slice.idx)"
					>
						<span class="flex min-w-0 items-center gap-2">
							<span class="h-2.5 w-2.5 shrink-0 rounded-full" :style="{backgroundColor: slice.color}" />
							<span class="truncate text-foreground">{{ slice.label }}</span>
						</span>
						<span class="shrink-0 tabular-nums text-muted-foreground">{{ formatVal(slice.value) }} ({{ slice.pctLabel }})</span>
					</button>
				</div>
			</div>

			<div
				v-if="hoveredSlice"
				class="pointer-events-none absolute z-20 w-48 rounded-lg border border-border bg-popover px-3 py-2 text-popover-foreground shadow-lg"
				:style="{left: `${hoveredSlice.tx}px`, top: `${hoveredSlice.ty}px`}"
			>
				<div class="flex items-center justify-between gap-2 text-xs">
					<div class="flex min-w-0 items-center gap-1.5">
						<span class="h-2 w-2 shrink-0 rounded-full" :style="{backgroundColor: hoveredSlice.color}" />
						<span class="truncate font-semibold text-foreground">{{ hoveredSlice.label }}</span>
					</div>
				</div>
				<p class="mt-1 text-xs tabular-nums text-muted-foreground">{{ formatVal(hoveredSlice.value) }} ({{ hoveredSlice.pctLabel }})</p>
			</div>
		</template>

		<template v-else>
			<svg
				ref="svgRef"
				:viewBox="`0 0 ${chartWidth} ${chartHeight}`"
				:style="{height: `${chartHeight}px`}"
				class="w-full overflow-visible"
				role="img"
				:aria-label="title || undefined"
				@mouseleave="hovered = null"
			>
				<g class="text-muted-foreground">
					<line
						v-for="tick in yTicks"
						:key="tick.value"
						:x1="padding.left"
						:x2="chartWidth - padding.right"
						:y1="tick.y"
						:y2="tick.y"
						stroke="currentColor"
						:stroke-opacity="hasNegative && tick.value === 0 ? 0.35 : 0.14"
					/>
					<text
						v-for="tick in yTicks"
						:key="`label-${tick.value}`"
						:x="padding.left - 8"
						:y="tick.y + 4"
						text-anchor="end"
						class="fill-current text-[11px] font-medium tabular-nums"
					>
						{{ formatVal(tick.value) }}
					</text>
				</g>

				<g v-if="chartType === 'line' || chartType === 'area'">
					<template v-if="chartType === 'area'">
						<path v-for="layer in lineSeries" :key="`area-${layer.key}`" :d="layer.areaPath" :fill="layer.color" fill-opacity="0.2" />
					</template>
					<path
						v-for="layer in lineSeries"
						:key="`line-${layer.key}`"
						:d="layer.linePath"
						fill="none"
						:stroke="layer.color"
						stroke-width="2"
						stroke-linejoin="round"
						stroke-linecap="round"
					/>
					<g v-if="hovered">
						<line
							:x1="hovered.cx"
							:x2="hovered.cx"
							:y1="padding.top"
							:y2="chartHeight - padding.bottom"
							stroke="currentColor"
							stroke-opacity="0.3"
							class="text-muted-foreground"
						/>
						<circle v-for="pt in hovered.points" :key="pt.key" :cx="hovered.cx" :cy="pt.y" r="4" :fill="pt.color" stroke="var(--card)" stroke-width="2" />
					</g>
				</g>

				<g v-else-if="chartType === 'stacked'">
					<template v-for="(slot, idx) in stackedSlots" :key="`${slot.label}-${idx}`">
						<path
							v-for="bar in slot.bars"
							:key="`${idx}-${bar.key}`"
							:d="bar.path"
							:fill="bar.color"
							class="transition-opacity"
							:class="hovered && hovered.idx !== idx ? 'opacity-35' : 'opacity-100'"
						/>
					</template>
				</g>

				<g v-else>
					<template v-for="(slot, idx) in barSlots" :key="`${slot.label}-${idx}`">
						<path
							v-for="bar in slot.bars"
							:key="`${idx}-${bar.key}`"
							:d="bar.path"
							:fill="bar.color"
							class="transition-opacity"
							:class="hovered && hovered.idx !== idx ? 'opacity-35' : 'opacity-100'"
						/>
					</template>
				</g>

				<g>
					<template v-for="(slot, idx) in hoverSlots" :key="`slot-${idx}`">
						<rect
							:x="slot.x"
							:y="padding.top"
							:width="slot.width"
							:height="plotHeight"
							fill="transparent"
							tabindex="0"
							class="cursor-pointer focus:outline-none"
							@mousemove="onHover($event, idx)"
							@focus="onFocus(idx)"
							@blur="hovered = null"
						/>
						<text v-if="slot.showLabel" :x="slot.cx" :y="chartHeight - 6" text-anchor="middle" class="fill-muted-foreground text-[11px] font-medium">
							{{ slot.shortLabel }}
						</text>
					</template>
				</g>
			</svg>

			<div
				v-if="hovered"
				class="pointer-events-none absolute z-20 w-48 rounded-lg border border-border bg-popover px-3 py-2 text-popover-foreground shadow-lg"
				:style="{left: `${hovered.tx}px`, top: `${hovered.ty}px`}"
			>
				<p class="mb-1 truncate text-xs font-semibold text-muted-foreground">{{ hovered.label }}</p>
				<div class="space-y-1">
					<div v-for="pt in hovered.points" :key="pt.key" class="flex items-center justify-between gap-2 text-xs">
						<div class="flex min-w-0 items-center gap-1.5">
							<span class="h-2 w-2 shrink-0 rounded-full" :style="{backgroundColor: pt.color}" />
							<span class="truncate text-muted-foreground">{{ pt.key }}</span>
						</div>
						<span class="font-medium tabular-nums">{{ formatVal(pt.value) }}</span>
					</div>
					<div v-if="chartType === 'stacked' && hovered.points.length > 1" class="flex items-center justify-between gap-2 border-t border-border pt-1 text-xs font-semibold">
						<span class="text-muted-foreground">{{ store.getTranslation('chat.interactive_ui.total') }}</span>
						<span class="tabular-nums">{{ formatVal(hovered.total) }}</span>
					</div>
				</div>
			</div>

			<div v-if="series.length > 1" class="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
				<button
					v-for="item in series"
					:key="item.key"
					type="button"
					class="flex items-center gap-1.5 text-xs transition-opacity"
					:class="disabledKeys.has(item.key) ? 'opacity-35' : 'opacity-100'"
					@click="toggleSeries(item.key)"
				>
					<span class="h-2 w-2 shrink-0 rounded-full" :style="{backgroundColor: item.color}" />
					<span class="text-muted-foreground">{{ item.key }}</span>
				</button>
			</div>
		</template>

		<ShadDialog v-if="!expanded" v-model:open="isExpanded">
			<ShadDialogContent class="flex max-h-[85vh] max-w-5xl flex-col gap-3">
				<ShadDialogHeader>
					<ShadDialogTitle class="text-sm font-semibold">{{ title || store.getTranslation('chat.interactive_ui.chart_title') }}</ShadDialogTitle>
				</ShadDialogHeader>
				<InteractiveChart :type="chartType" :data="data" :x-key="xKey" :y-keys="yKeys" :title="title" :unit="unit" expanded />
			</ShadDialogContent>
		</ShadDialog>
	</div>
</template>

<script setup lang="ts">
import {useElementSize} from '@vueuse/core';
import {type LucideIcon, AreaChart, BarChart3, Download, ImageDown, Layers, LineChart, Maximize2, PieChart, CircleDot} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {ANALYTICS_COLORS, formatNumber} from '~/utils/analytics';
import {niceRangeTicks} from '~/utils/chartScale';
import {downloadCsv, downloadSvgAsPng} from '~/utils/interactiveUi/export';

type ChartType = 'bar' | 'stacked' | 'line' | 'area' | 'horizontal' | 'donut' | 'pie';

const store = useMainStore();

const props = defineProps<{
	type?: string;
	data?: unknown[];
	xKey?: string;
	yKeys?: string[];
	title?: string;
	unit?: string;
	expanded?: boolean;
}>();

const chartRef = ref<HTMLElement | null>(null);
const svgRef = ref<SVGSVGElement | null>(null);
const {width: measuredWidth} = useElementSize(chartRef);
const chartWidth = computed(() => Math.max(300, Math.round(measuredWidth.value || 520)));
const chartHeight = computed(() => (props.expanded ? 340 : 210));
const padding = {top: 10, right: 12, bottom: 26, left: 56};
const plotWidth = computed(() => Math.max(1, chartWidth.value - padding.left - padding.right));
const plotHeight = computed(() => chartHeight.value - padding.top - padding.bottom);

const radialSize = computed(() => (props.expanded ? 280 : 200));
const radialCenter = computed(() => radialSize.value / 2);
const radialOuter = computed(() => radialSize.value / 2 - 8);
const radialInner = computed(() => Math.round(radialOuter.value * 0.58));

const isExpanded = ref(false);
const overrideType = ref<ChartType | null>(null);

watch(
	() => props.type,
	() => {
		overrideType.value = null;
	}
);

const baseType = computed<ChartType>(() => {
	const t = props.type;
	if (t === 'stacked' || t === 'line' || t === 'area' || t === 'horizontal' || t === 'donut' || t === 'pie') return t;
	return 'bar';
});

const chartType = computed<ChartType>(() => overrideType.value ?? baseType.value);

const rows = computed<Array<Record<string, unknown>>>(() => {
	if (!Array.isArray(props.data)) return [];
	return props.data.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item));
});

const resolvedXKey = computed(() => {
	if (props.xKey) return props.xKey;
	const first = rows.value[0];
	if (!first) return 'label';
	const stringKey = Object.keys(first).find(k => typeof first[k] === 'string');
	return stringKey ?? Object.keys(first)[0] ?? 'label';
});

const series = computed(() => {
	const first = rows.value[0];
	const explicit = Array.isArray(props.yKeys) ? props.yKeys.filter((k): k is string => typeof k === 'string' && k.length > 0) : [];
	const keys = explicit.length > 0 ? explicit : first ? Object.keys(first).filter(k => k !== resolvedXKey.value && typeof first[k] === 'number') : [];
	return keys.slice(0, 8).map((key, idx) => ({
		key,
		color: ANALYTICS_COLORS[idx % ANALYTICS_COLORS.length]!,
	}));
});

const switcherOptions = computed(() => {
	if (baseType.value === 'donut' || baseType.value === 'pie') {
		return [
			{type: 'donut' as const, icon: CircleDot, label: store.getTranslation('chat.interactive_ui.chart_donut')},
			{type: 'pie' as const, icon: PieChart, label: store.getTranslation('chat.interactive_ui.chart_pie')},
		];
	}
	if (baseType.value === 'horizontal') return [];
	const items: {type: ChartType; icon: LucideIcon; label: string}[] = [
		{type: 'bar' as const, icon: BarChart3, label: store.getTranslation('chat.interactive_ui.chart_bar')},
		{type: 'line' as const, icon: LineChart, label: store.getTranslation('chat.interactive_ui.chart_line')},
		{type: 'area' as const, icon: AreaChart, label: store.getTranslation('chat.interactive_ui.chart_area')},
	];
	if (series.value.length > 1) {
		items.splice(1, 0, {type: 'stacked' as const, icon: Layers, label: store.getTranslation('chat.interactive_ui.chart_stacked')});
	}
	return items;
});

function setChartType(next: ChartType) {
	overrideType.value = next;
	hovered.value = null;
	hoveredSlice.value = null;
}

const disabledKeys = ref(new Set<string>());
const disabledSlices = ref(new Set<number>());

function toggleSeries(key: string) {
	const next = new Set(disabledKeys.value);
	if (next.has(key)) next.delete(key);
	else if (next.size < series.value.length - 1) next.add(key);
	disabledKeys.value = next;
}

const activeSeries = computed(() => series.value.filter(s => !disabledKeys.value.has(s.key)));

function numericValue(row: Record<string, unknown>, key: string): number {
	const raw = Object.hasOwn(row, key) ? row[key] : 0;
	const n = typeof raw === 'number' ? raw : Number(raw);
	return Number.isFinite(n) ? n : 0;
}

function rowLabel(row: Record<string, unknown>): string {
	const raw = Object.hasOwn(row, resolvedXKey.value) ? row[resolvedXKey.value] : '';
	return raw == null ? '' : String(raw);
}

function formatVal(n: number): string {
	const sign = n < 0 ? '-' : '';
	const abs = Math.abs(n);
	const formatted = formatNumber(Math.round(abs * 100) / 100);
	if (!props.unit) return `${sign}${formatted}`;
	return props.unit === '$' || props.unit === '€' || props.unit === '£' ? `${sign}${props.unit}${formatted}` : `${sign}${formatted}${props.unit}`;
}

const yDomain = computed(() => {
	let minVal = 0;
	let maxVal = 0;
	if (chartType.value === 'stacked') {
		for (const row of rows.value) {
			let posSum = 0;
			let negSum = 0;
			for (const s of activeSeries.value) {
				const v = numericValue(row, s.key);
				if (v >= 0) posSum += v;
				else negSum += v;
			}
			if (posSum > maxVal) maxVal = posSum;
			if (negSum < minVal) minVal = negSum;
		}
	} else {
		for (const row of rows.value) {
			for (const s of activeSeries.value) {
				const v = numericValue(row, s.key);
				if (v > maxVal) maxVal = v;
				if (v < minVal) minVal = v;
			}
		}
	}
	return {min: minVal, max: maxVal};
});

const rawTicks = computed(() => niceRangeTicks(yDomain.value.min, yDomain.value.max));
const yMin = computed(() => rawTicks.value[0] ?? 0);
const yMax = computed(() => {
	const top = rawTicks.value.at(-1) ?? 1;
	return top > yMin.value ? top : yMin.value + 1;
});
const hasNegative = computed(() => yMin.value < 0 && yMax.value > 0);

function yAt(value: number): number {
	return padding.top + plotHeight.value - ((value - yMin.value) / Math.max(1e-9, yMax.value - yMin.value)) * plotHeight.value;
}

const yTicks = computed(() => rawTicks.value.map(value => ({value, y: yAt(value)})));

function xAtLine(idx: number): number {
	if (rows.value.length <= 1) return padding.left + plotWidth.value / 2;
	return padding.left + (idx / (rows.value.length - 1)) * plotWidth.value;
}

function roundedTopRectPath(x: number, y: number, w: number, h: number, r: number): string {
	if (h <= 0 || w <= 0) return '';
	const radius = Math.min(r, w / 2, h);
	const bottom = y + h;
	return `M ${x} ${bottom} L ${x} ${y + radius} Q ${x} ${y} ${x + radius} ${y} L ${x + w - radius} ${y} Q ${x + w} ${y} ${x + w} ${y + radius} L ${x + w} ${bottom} Z`;
}

function roundedBottomRectPath(x: number, y: number, w: number, h: number, r: number): string {
	if (h <= 0 || w <= 0) return '';
	const radius = Math.min(r, w / 2, h);
	const bottom = y + h;
	return `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${bottom - radius} Q ${x + w} ${bottom} ${x + w - radius} ${bottom} L ${x + radius} ${bottom} Q ${x} ${bottom} ${x} ${bottom - radius} Z`;
}

function rectPath(x: number, y: number, w: number, h: number): string {
	if (h <= 0 || w <= 0) return '';
	return `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`;
}

const horizontalRows = computed(() => {
	const primaryKey = activeSeries.value[0]?.key ?? series.value[0]?.key;
	if (!primaryKey) return [];
	const maxAbs = Math.max(1, ...rows.value.map(r => Math.abs(numericValue(r, primaryKey))));
	return rows.value.map((r, idx) => {
		const value = numericValue(r, primaryKey);
		return {
			label: rowLabel(r),
			value,
			pct: Math.max(2, Math.round((Math.abs(value) / maxAbs) * 100)),
			color: value < 0 ? 'var(--destructive)' : ANALYTICS_COLORS[idx % ANALYTICS_COLORS.length]!,
		};
	});
});

const barSlots = computed(() => {
	const n = rows.value.length;
	const k = activeSeries.value.length;
	if (!n || !k) return [];
	const slotWidth = plotWidth.value / n;
	const groupWidth = Math.min(56, Math.max(10, slotWidth * 0.68));
	const gap = k > 1 ? 3 : 0;
	const barWidth = Math.max(4, (groupWidth - gap * (k - 1)) / k);
	const zeroY = yAt(0);

	return rows.value.map((row, idx) => {
		const cx = padding.left + idx * slotWidth + slotWidth / 2;
		const startX = cx - groupWidth / 2;
		const bars = activeSeries.value.map((s, si) => {
			const val = numericValue(row, s.key);
			const x = startX + si * (barWidth + gap);
			if (val < 0) {
				const bottom = yAt(val);
				return {
					key: s.key,
					color: s.color,
					path: roundedBottomRectPath(x, zeroY, barWidth, Math.max(0, bottom - zeroY), 4),
				};
			}
			const top = yAt(val);
			return {
				key: s.key,
				color: s.color,
				path: roundedTopRectPath(x, top, barWidth, Math.max(0, zeroY - top), 4),
			};
		});
		return {label: rowLabel(row), bars};
	});
});

const stackedSlots = computed(() => {
	const n = rows.value.length;
	if (!n || activeSeries.value.length === 0) return [];
	const slotWidth = plotWidth.value / n;
	const barWidth = Math.min(56, Math.max(10, slotWidth * 0.6));

	return rows.value.map((row, idx) => {
		const cx = padding.left + idx * slotWidth + slotWidth / 2;
		const x = cx - barWidth / 2;
		const positives = activeSeries.value.filter(s => numericValue(row, s.key) > 0);
		const negatives = activeSeries.value.filter(s => numericValue(row, s.key) < 0);
		const lastPosKey = positives.at(-1)?.key;
		const lastNegKey = negatives.at(-1)?.key;
		let posBase = 0;
		let negBase = 0;
		const bars: Array<{key: string; color: string; path: string}> = [];

		for (const s of activeSeries.value) {
			const val = numericValue(row, s.key);
			if (val === 0) continue;
			if (val > 0) {
				const y0 = yAt(posBase);
				posBase += val;
				const y1 = yAt(posBase);
				bars.push({
					key: s.key,
					color: s.color,
					path: s.key === lastPosKey ? roundedTopRectPath(x, y1, barWidth, Math.max(0, y0 - y1), 4) : rectPath(x, y1, barWidth, Math.max(0, y0 - y1)),
				});
			} else {
				const y0 = yAt(negBase);
				negBase += val;
				const y1 = yAt(negBase);
				bars.push({
					key: s.key,
					color: s.color,
					path: s.key === lastNegKey ? roundedBottomRectPath(x, y0, barWidth, Math.max(0, y1 - y0), 4) : rectPath(x, y0, barWidth, Math.max(0, y1 - y0)),
				});
			}
		}
		return {label: rowLabel(row), bars};
	});
});

const lineSeries = computed(() => {
	if (!rows.value.length) return [];
	const zeroY = yAt(0);
	return activeSeries.value.map(s => {
		const pts = rows.value.map((row, i) => ({x: xAtLine(i), y: yAt(numericValue(row, s.key))}));
		const linePath = pts.length === 1 ? `M ${pts[0]!.x.toFixed(1)},${pts[0]!.y.toFixed(1)}` : `M ${pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L ')}`;
		const areaPath = pts.length <= 1 ? '' : `${linePath} L ${pts.at(-1)!.x.toFixed(1)},${zeroY.toFixed(1)} L ${pts[0]!.x.toFixed(1)},${zeroY.toFixed(1)} Z`;
		return {key: s.key, color: s.color, linePath, areaPath};
	});
});

const allSlices = computed(() => {
	const primaryKey = series.value[0]?.key;
	if (!primaryKey) return [];
	const valid = rows.value
		.map((r, idx) => ({idx, label: rowLabel(r), value: numericValue(r, primaryKey), color: ANALYTICS_COLORS[idx % ANALYTICS_COLORS.length]!}))
		.filter(item => item.value > 0);
	const total = valid.reduce((sum, item) => sum + item.value, 0);
	if (!(total > 0)) return [];
	return valid.map(item => ({
		...item,
		pct: (item.value / total) * 100,
		pctLabel: `${((item.value / total) * 100).toFixed(1)}%`,
	}));
});

function toggleSlice(idx: number) {
	const next = new Set(disabledSlices.value);
	if (next.has(idx)) next.delete(idx);
	else if (next.size < allSlices.value.length - 1) next.add(idx);
	disabledSlices.value = next;
}

const activeSlices = computed(() => allSlices.value.filter(s => !disabledSlices.value.has(s.idx)));
const sliceTotal = computed(() => activeSlices.value.reduce((sum, item) => sum + item.value, 0));

function polar(cx: number, cy: number, r: number, angle: number) {
	return {x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle)};
}

function arcPath(cx: number, cy: number, outerR: number, innerR: number, startAngle: number, endAngle: number): string {
	const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
	const p1 = polar(cx, cy, outerR, startAngle);
	const p2 = polar(cx, cy, outerR, endAngle);
	if (innerR <= 0) {
		return `M ${cx.toFixed(2)} ${cy.toFixed(2)} L ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${outerR} ${outerR} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} Z`;
	}
	const p3 = polar(cx, cy, innerR, endAngle);
	const p4 = polar(cx, cy, innerR, startAngle);
	return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${outerR} ${outerR} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)} A ${innerR} ${innerR} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)} Z`;
}

const pieArcs = computed(() => {
	const total = sliceTotal.value;
	if (!(total > 0)) return [];
	const innerR = chartType.value === 'donut' ? radialInner.value : 0;
	let angle = -Math.PI / 2;
	return activeSlices.value.map(slice => {
		const sweep = (slice.value / total) * Math.PI * 2;
		const start = angle;
		const end = angle + sweep;
		angle = end;
		const pct = (slice.value / total) * 100;
		return {
			...slice,
			pctLabel: `${pct.toFixed(1)}%`,
			path: arcPath(radialCenter.value, radialCenter.value, radialOuter.value, innerR, start, end),
		};
	});
});

const hoverSlots = computed(() => {
	const n = rows.value.length;
	if (!n) return [];
	const slotW = plotWidth.value / n;
	const step = Math.max(1, Math.ceil(n / 6));
	const maxChars = Math.max(4, Math.floor((slotW - 4) / 6.5));
	const isLine = chartType.value === 'line' || chartType.value === 'area';

	return rows.value.map((row, idx) => {
		const label = rowLabel(row);
		const cx = isLine ? xAtLine(idx) : padding.left + idx * slotW + slotW / 2;
		const shortLabel = label.length > maxChars ? `${label.slice(0, Math.max(1, maxChars - 1))}…` : label;
		return {
			label,
			shortLabel,
			cx,
			x: isLine ? (n === 1 ? padding.left : Math.max(padding.left, cx - slotW / 2)) : padding.left + idx * slotW,
			width: isLine && n === 1 ? plotWidth.value : slotW,
			showLabel: n <= 7 || idx === 0 || idx === n - 1 || idx % step === 0,
		};
	});
});

const hovered = ref<{
	idx: number;
	label: string;
	cx: number;
	tx: number;
	ty: number;
	total: number;
	points: Array<{key: string; color: string; value: number; y: number}>;
} | null>(null);

const hoveredSlice = ref<{
	idx: number;
	label: string;
	color: string;
	value: number;
	pctLabel: string;
	tx: number;
	ty: number;
} | null>(null);

function buildHover(idx: number, tx: number, ty: number) {
	const row = rows.value[idx];
	const slot = hoverSlots.value[idx];
	if (!row || !slot) return null;
	const points = activeSeries.value.map(s => {
		const value = numericValue(row, s.key);
		return {key: s.key, color: s.color, value, y: yAt(value)};
	});
	const total = points.reduce((sum, pt) => sum + pt.value, 0);
	return {idx, label: slot.label, cx: slot.cx, tx, ty, total, points};
}

function onHover(event: MouseEvent, idx: number) {
	if (!chartRef.value) return;
	const rect = chartRef.value.getBoundingClientRect();
	const relX = event.clientX - rect.left;
	const tx = relX + 204 > rect.width ? Math.max(8, relX - 204) : Math.min(rect.width - 200, relX + 12);
	const ty = Math.max(8, Math.min(chartHeight.value - 64, event.clientY - rect.top - 24));
	hovered.value = buildHover(idx, tx, ty);
}

function onFocus(idx: number) {
	const slot = hoverSlots.value[idx];
	if (!slot) return;
	const width = chartRef.value?.clientWidth || chartWidth.value;
	const tx = slot.cx + 204 > width ? Math.max(8, slot.cx - 204) : Math.min(width - 200, slot.cx + 12);
	hovered.value = buildHover(idx, tx, padding.top + 8);
}

function onSliceHover(event: MouseEvent, slice: {idx: number; label: string; color: string; value: number; pctLabel: string}) {
	if (!chartRef.value) return;
	const rect = chartRef.value.getBoundingClientRect();
	const relX = event.clientX - rect.left;
	const tx = relX + 204 > rect.width ? Math.max(8, relX - 204) : Math.min(rect.width - 200, relX + 12);
	const ty = Math.max(8, Math.min(radialSize.value - 24, event.clientY - rect.top - 16));
	hoveredSlice.value = {...slice, tx, ty};
}

function onSliceFocus(slice: {idx: number; label: string; color: string; value: number; pctLabel: string}) {
	hoveredSlice.value = {...slice, tx: 12, ty: 44};
}

function exportCsv() {
	const headers = [resolvedXKey.value, ...series.value.map(s => s.key)];
	const data = rows.value.map(row => [rowLabel(row), ...series.value.map(s => numericValue(row, s.key))]);
	downloadCsv(props.title || 'chart', headers, data);
}

function exportPng() {
	if (!svgRef.value || !chartRef.value) return;
	downloadSvgAsPng(svgRef.value, props.title || 'chart', chartRef.value);
}
</script>
