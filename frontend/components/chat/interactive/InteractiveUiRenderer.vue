<template>
	<div class="not-prose my-3 w-full max-w-3xl space-y-3" data-testid="interactive-ui">
		<InteractiveUiNode
			v-for="(node, idx) in nodes"
			:key="`root-${idx}`"
			:node="node"
			:path="`root-${idx}`"
			:state="state"
			:initial-state="initialState"
			:disabled="disabled"
			@update-state="(patch, immediate) => emit('update-state', patch, immediate)"
			@action="payload => emit('action', payload)"
		/>
	</div>
</template>

<script setup lang="ts">
import type {UiNode} from '~/utils/interactiveUi';
import InteractiveUiNode, {type InteractiveActionEvent} from './InteractiveUiNode.vue';

defineProps<{
	nodes: UiNode[];
	state: Record<string, unknown>;
	initialState: Record<string, unknown>;
	disabled?: boolean;
}>();

const emit = defineEmits<{
	'update-state': [patch: Record<string, unknown>, immediate: boolean];
	action: [event: InteractiveActionEvent];
}>();
</script>
