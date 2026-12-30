<template>
	<div class="space-y-1" data-testid="guard-score-bar">
		<div class="relative h-2 w-full rounded-full bg-muted">
			<div class="h-2 rounded-full" :class="matched ? 'bg-destructive' : 'bg-primary'" :style="{width: `${Math.round(score * 100)}%`}" />
			<div v-if="threshold !== null" class="absolute -top-1 h-4 w-0.5 bg-foreground" :style="{left: `${Math.round(threshold * 100)}%`}" :title="store.getTranslation('guard.settings.threshold')" />
		</div>
		<p class="text-xs text-muted-foreground">
			{{ store.getTranslation('guard.settings.score', {score: score.toFixed(2), threshold: threshold === null ? '–' : threshold.toFixed(2)}) }}
		</p>
	</div>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';

const props = defineProps<{score: number; threshold: number | null}>();
const store = useMainStore();
const matched = computed(() => props.threshold !== null && props.score >= props.threshold);
</script>
