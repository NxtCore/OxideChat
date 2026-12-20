<template>
	<p :class="classes">
		<InteractiveUiChildren :nodes="node.children" :path="path" />
	</p>
</template>

<script setup lang="ts">
import {asEnum, type UiElementNode} from '~/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren.vue';

const props = defineProps<{node: UiElementNode; path: string}>();
const {resolved, bool} = useInteractiveUiNode(() => props.node);

const VARIANTS = {
	default: 'text-foreground',
	muted: 'text-muted-foreground',
	lead: 'text-foreground/90 leading-relaxed',
	mono: 'font-mono text-foreground',
	success: 'text-primary',
	warning: 'text-warning',
	destructive: 'text-destructive',
} as const;

const classes = computed(() => {
	const variant = asEnum(resolved.value.variant, Object.keys(VARIANTS) as (keyof typeof VARIANTS)[], 'default');
	const size = asEnum(resolved.value.size, ['xs', 'sm', 'md', 'lg'] as const, 'sm');
	const sizeClass = size === 'xs' ? 'text-xs' : size === 'lg' ? 'text-base' : 'text-sm';
	return [VARIANTS[variant], sizeClass, bool('bold') ? 'font-semibold' : ''];
});
</script>
