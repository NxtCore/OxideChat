<template>
	<svg :viewBox="`0 0 ${width} ${height}`" shape-rendering="crispEdges" aria-hidden="true" :data-testid="`easter-egg-${kind}`" :data-asleep="asleep" :data-found="!silhouette">
		<template v-if="strideRuns">
			<g class="chonk-stride-a">
				<rect v-for="(run, i) in runs" :key="i" :x="run.x" :y="run.y" :width="run.width" height="1" :fill="run.fill" :class="run.cls" />
			</g>
			<g class="chonk-stride-b">
				<rect v-for="(run, i) in strideRuns" :key="i" :x="run.x" :y="run.y" :width="run.width" height="1" :fill="run.fill" :class="run.cls" />
			</g>
		</template>
		<template v-else>
			<rect v-for="(run, i) in runs" :key="i" :x="run.x" :y="run.y" :width="run.width" height="1" :fill="run.fill" :class="run.cls" />
		</template>
	</svg>
</template>

<script setup lang="ts">
import type {EasterEgg} from '~/types/generated/EasterEgg';
import {CHONK_PALETTE, CHONK_PIXELS, CHONK_RUN_PIXELS} from '~/utils/easterEggs';

const props = defineProps<{kind: EasterEgg; asleep?: boolean; display?: boolean; silhouette?: boolean; running?: boolean}>();

type PixelRun = {x: number; y: number; width: number; fill?: string; cls?: string};

function toRuns(pixelRows: string[]): PixelRun[] {
	return pixelRows.flatMap((row, y) => {
		const cells = [...row].map(cell => (cell === 'E' && props.asleep ? 'o' : cell));
		const result: PixelRun[] = [];
		cells.forEach((cell, x) => {
			if (!CHONK_PALETTE[cell]) return;
			const fill = props.silhouette ? undefined : CHONK_PALETTE[cell];
			const cls = props.silhouette ? 'fill-muted-foreground/30' : undefined;
			const last = result.at(-1);
			if (last && last.fill === fill && last.cls === cls && last.x + last.width === x) last.width++;
			else result.push({x, y, width: 1, fill, cls});
		});
		return result;
	});
}

const rows = computed(() => CHONK_PIXELS[props.kind]);
const width = computed(() => Math.max(...rows.value.map(row => row.length)));
const height = computed(() => rows.value.length);

const runs = computed(() => toRuns(rows.value));
const strideRuns = computed(() => {
	if (!props.running) return null;
	const alt = CHONK_RUN_PIXELS[props.kind];
	return alt ? toRuns(alt) : null;
});

const {meet} = useEasterEggs();
const mounted = ref(false);
onMounted(() => (mounted.value = true));
watch([mounted, () => props.kind, () => props.display], ([ready, kind, display]) => {
	if (ready && !display) meet(kind);
});
</script>
