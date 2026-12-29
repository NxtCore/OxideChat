<template>
	<SettingsAccessibleChart v-slot="{titleId}" :title="chartTitle" :columns="tableColumns" :rows="tableRows">
		<div ref="chartRef" class="relative">
			<svg
				:viewBox="`0 0 ${chartWidth} ${chartHeight}`"
				class="h-[200px] w-full overflow-visible"
				role="group"
				:aria-labelledby="titleId"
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
						stroke-opacity="0.14"
					/>
					<text
						v-for="tick in yTicks"
						:key="`label-${tick.value}`"
						:x="padding.left - 8"
						:y="tick.y + 4"
						text-anchor="end"
						class="fill-current text-[11px] font-medium tabular-nums"
					>
						{{ formatNumber(tick.value) }}
					</text>
				</g>

				<g>
					<template v-for="(bar, idx) in bars" :key="bar.label">
						<path
							:d="bar.path"
							fill="var(--chart-1)"
							class="transition-opacity"
							:class="hovered && hovered.idx !== idx ? 'opacity-35' : 'opacity-100'"
						/>
						<rect
							:x="bar.slotX"
							:y="padding.top"
							:width="bar.slotWidth"
							:height="plotHeight"
							fill="transparent"
							tabindex="0"
							role="graphics-symbol"
							:aria-label="`${bar.label}: ${formatNumber(bar.requests)}`"
							class="cursor-pointer focus-visible:outline-none focus-visible:stroke-ring focus-visible:stroke-2"
							@mousemove="onHover($event, idx)"
							@focus="onFocus(idx)"
							@blur="hovered = null"
						/>
						<text
							:x="bar.cx"
							:y="chartHeight - 6"
							text-anchor="middle"
							class="fill-muted-foreground text-[11px] font-medium"
						>
							{{ bar.shortLabel }}
						</text>
					</template>
				</g>
			</svg>

			<div
				v-if="hovered"
				class="pointer-events-none absolute z-20 w-48 rounded-lg border border-border bg-popover px-3 py-2 text-popover-foreground shadow-lg"
				:style="{left: `${hovered.tx}px`, top: `${hovered.ty}px`}"
			>
				<p class="truncate text-xs font-semibold text-muted-foreground">{{ hovered.label }}</p>
				<p class="mt-0.5 text-sm font-bold tabular-nums text-foreground">{{ formatNumber(hovered.requests) }}</p>
			</div>
		</div>
	</SettingsAccessibleChart>
</template>

<script setup lang="ts">
import {useMainStore} from '@/stores';
import {useElementSize} from '@vueuse/core';

export interface RequestVolumeRow {
	label: string;
	requests: number;
}

const props = defineProps<{
	data: RequestVolumeRow[];
	title?: string;
}>();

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
</script>
