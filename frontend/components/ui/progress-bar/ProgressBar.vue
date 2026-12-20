<script setup lang="ts">
import type {HTMLAttributes} from 'vue';
import {computed} from 'vue';
import {cn} from '@/lib/utils';

const props = withDefaults(
	defineProps<{
		value: number;
		min?: number;
		max?: number;
		label: string;
		valueText?: string;
		barClass?: HTMLAttributes['class'];
		class?: HTMLAttributes['class'];
	}>(),
	{
		min: 0,
		max: 100,
		valueText: undefined,
	}
);

const clamped = computed(() => Math.min(props.max, Math.max(props.min, props.value)));
const percentage = computed(() => {
	const range = props.max - props.min;
	if (range <= 0) return 0;
	return ((clamped.value - props.min) / range) * 100;
});
</script>

<template>
	<div
		role="progressbar"
		:aria-valuenow="Math.round(clamped)"
		:aria-valuemin="min"
		:aria-valuemax="max"
		:aria-label="label"
		:aria-valuetext="valueText"
		:class="cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', props.class)"
	>
		<div :class="cn('h-full rounded-full transition-all bg-primary', props.barClass)" :style="{width: `${percentage}%`}" />
	</div>
</template>
