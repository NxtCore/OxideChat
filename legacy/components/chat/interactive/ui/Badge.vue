<template>
	<ShadBadge :variant="variant">
		<InteractiveUiChildren :nodes="node.children" :path="path" />
	</ShadBadge>
</template>

<script setup lang="ts">
import {asEnum, type UiElementNode} from '~/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren.vue';

const props = defineProps<{node: UiElementNode; path: string}>();
const {resolved} = useInteractiveUiNode(() => props.node);

const variant = computed(() => asEnum(resolved.value.variant, ['default', 'secondary', 'outline', 'destructive'] as const, 'secondary'));
</script>
