<template>
	<svg :viewBox="`0 0 ${width} ${height}`" shape-rendering="crispEdges" aria-hidden="true" :data-testid="`easter-egg-${kind}`" :data-asleep="asleep" :data-found="!silhouette">
		<rect v-for="(run, i) in runs" :key="i" :x="run.x" :y="run.y" :width="run.width" height="1" :class="run.fill" />
	</svg>
</template>

<script setup lang="ts">
import type {EasterEgg} from '~/types/generated/EasterEgg';
import {CHONK_PIXELS} from '~/utils/easterEggs';

const props = defineProps<{kind: EasterEgg; asleep?: boolean; display?: boolean; silhouette?: boolean}>();

const FILLS: Record<string, string> = {o: 'fill-foreground', b: 'fill-muted', p: 'fill-primary', X: 'fill-foreground', E: 'fill-foreground'};

const rows = computed(() => CHONK_PIXELS[props.kind]);
const width = computed(() => Math.max(...rows.value.map(row => row.length)));
const height = computed(() => rows.value.length);

const runs = computed(() =>
	rows.value.flatMap((row, y) => {
		const cells = [...row].map(cell => (cell === 'E' && props.asleep ? 'b' : cell));
		const result: {x: number; y: number; width: number; fill: string}[] = [];
		cells.forEach((cell, x) => {
			const fill = FILLS[cell] && (props.silhouette ? 'fill-muted-foreground/30' : FILLS[cell]);
			if (!fill) return;
			const last = result.at(-1);
			if (last && last.fill === fill && last.x + last.width === x) last.width++;
			else result.push({x, y, width: 1, fill});
		});
		return result;
	})
);

const {meet} = useEasterEggs();
onMounted(() => {
	if (!props.display) watch(() => props.kind, meet, {immediate: true});
});
</script>
