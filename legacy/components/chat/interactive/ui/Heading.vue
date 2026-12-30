<template>
	<component :is="`h${level}`" :class="classes">
		<InteractiveUiChildren :nodes="node.children" :path="path" />
	</component>
</template>

<script setup lang="ts">
import type {UiElementNode} from '~/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren.vue';

const props = defineProps<{node: UiElementNode; path: string}>();
const {num} = useInteractiveUiNode(() => props.node);

const level = computed(() => Math.max(1, Math.min(4, Math.trunc(num('level', 3)))));
const classes = computed(() => {
	switch (level.value) {
		case 1:
			return 'text-xl font-bold tracking-tight text-foreground';
		case 2:
			return 'text-lg font-semibold tracking-tight text-foreground';
		case 4:
			return 'text-sm font-semibold text-foreground';
		default:
			return 'text-base font-semibold text-foreground';
	}
});
</script>
