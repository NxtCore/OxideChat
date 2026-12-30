<template>
	<div class="not-prose my-3 w-full max-w-3xl space-y-3" data-testid="interactive-ui">
		<InteractiveUiChildren :nodes="nodes" :path="path || 'root'" />
	</div>
</template>

<script setup lang="ts">
import type {UiNode} from '~/utils/interactiveUi';
import type {InteractiveActionEvent} from '~/composables/useInteractiveUiHost';
import InteractiveUiChildren from './InteractiveUiChildren.vue';

const props = defineProps<{
	nodes: UiNode[];
	state: Record<string, unknown>;
	initialState: Record<string, unknown>;
	disabled?: boolean;
	path?: string;
}>();

const emit = defineEmits<{
	'update-state': [patch: Record<string, unknown>, immediate: boolean];
	action: [event: InteractiveActionEvent];
}>();

provideInteractiveUiHost({
	state: toRef(props, 'state'),
	initialState: toRef(props, 'initialState'),
	disabled: computed(() => props.disabled ?? false),
	updateState: (patch, immediate) => emit('update-state', patch, immediate),
	action: event => emit('action', event),
});
</script>
