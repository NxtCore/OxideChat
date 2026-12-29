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
						{{ formatTokens(tick.value) }}
					</text>
				</g>

				<g>
					<path
						v-for="layer in areaLayers"
						:key="layer.key"
						:d="layer.areaPath"
						:fill="layer.color"
						fill-opacity="0.22"
					/>
					<path
						v-for="layer in areaLayers"
						:key="`line-${layer.key}`"
						:d="layer.linePath"
						fill="none"
						:stroke="layer.color"
						:stroke-dasharray="layer.dashArray"
						stroke-width="2"
						stroke-linejoin="round"
						stroke-linecap="round"
					/>
				</g>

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
					<circle
						v-for="pt in hovered.points"
						:key="pt.key"
						:cx="hovered.cx"
						:cy="pt.y"
						r="4"
						:fill="pt.color"
						stroke="var(--card)"
						stroke-width="2"
					/>
				</g>

				<g>
					<template v-for="(slot, idx) in hoverSlots" :key="slot.day">
						<rect
							:x="slot.x"
							:y="padding.top"
							:width="slot.width"
							:height="plotHeight"
							fill="transparent"
							tabindex="0"
							role="graphics-symbol"
							:aria-label="slot.ariaLabel"
							class="cursor-pointer focus-visible:outline-none focus-visible:stroke-ring focus-visible:stroke-2"
							@mousemove="onHover($event, idx)"
							@focus="onFocus(idx)"
							@blur="hovered = null"
						/>
						<text
							v-if="slot.showLabel"
							:x="slot.cx"
							:y="chartHeight - 6"
							text-anchor="middle"
							class="fill-muted-foreground text-[11px] font-medium"
						>
							{{ slot.label }}
						</text>
					</template>
				</g>
			</svg>

			<div
				v-if="hovered"
				class="pointer-events-none absolute z-20 w-52 rounded-lg border border-border bg-popover px-3 py-2.5 text-popover-foreground shadow-lg"
				:style="{left: `${hovered.tx}px`, top: `${hovered.ty}px`}"
			>
				<p class="mb-1.5 text-xs font-semibold text-muted-foreground">{{ hovered.day }}</p>
				<div class="space-y-1">
					<div v-for="pt in hovered.points" :key="pt.key" class="flex items-center justify-between gap-3 text-xs">
						<div class="flex items-center gap-1.5">
							<span class="h-2 w-2 shrink-0 rounded-full" :style="{backgroundColor: pt.color}" aria-hidden="true" />
							<span class="text-muted-foreground">{{ pt.name }}</span>
						</div>
						<span class="font-medium tabular-nums">{{ formatTokens(pt.value) }}</span>
					</div>
				</div>
			</div>

			<div class="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
				<button
					v-for="item in seriesKeys"
					:key="item.key"
					type="button"
					:aria-pressed="!disabledKeys.has(item.key)"
					class="flex items-center gap-1.5 rounded px-1 py-0.5 text-xs transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
					:class="disabledKeys.has(item.key) ? 'opacity-35' : 'opacity-100'"
					@click="toggleSeries(item.key)"
				>
					<span class="h-2 w-2 shrink-0 rounded-full" :style="{backgroundColor: item.color}" aria-hidden="true" />
					<span class="text-muted-foreground">{{ item.name }}</span>
				</button>
			</div>
		</div>
	</SettingsAccessibleChart>
</template>

<script setup lang="ts">
import {useMainStore} from '@/stores';
import {useElementSize} from '@vueuse/core';

export interface TokenAreaRow {
	day: string;
	input: number;
	output: number;
	reasoning: number;
}

const props = defineProps<{
	data: TokenAreaRow[];
	categories: Record<'input' | 'output' | 'reasoning', {name: string; color: string}>;
	title?: string;
}>();

const store = useMainStore();
const chartTitle = computed(() => props.title || store.getTranslation('settings.analytics.chart_tokens'));
const tableColumns = computed(() => [
	{key: 'day', label: store.getTranslation('settings.analytics.date'), align: 'left' as const},
	{key: 'input', label: props.categories.input?.name ?? store.getTranslation('settings.analytics.input'), align: 'right' as const},
	{key: 'output', label: props.categories.output?.name ?? store.getTranslation('settings.analytics.output'), align: 'right' as const},
	{key: 'reasoning', label: props.categories.reasoning?.name ?? store.getTranslation('settings.analytics.reasoning'), align: 'right' as const},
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
		const areaPath =
			topPts.length === 1
				? ''
				: `M ${topPts.join(' L ')} L ${botPts.join(' L ')} Z`;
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
</script>
