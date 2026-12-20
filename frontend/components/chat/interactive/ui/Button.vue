<template>
	<ShadButton
		type="button"
		:variant="variant"
		size="sm"
		:disabled="isDisabled"
		:data-testid="str('action') ? `interactive-button-${str('action')}` : 'interactive-button'"
		@click="onClick"
	>
		<template v-if="str('label')">{{ str('label') }}</template>
		<InteractiveUiChildren v-else :nodes="node.children" :path="path" />
	</ShadButton>
</template>

<script setup lang="ts">
import {asEnum, evaluateStateUpdates, resolveProps, type UiElementNode} from '~/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren.vue';

const props = defineProps<{node: UiElementNode; path: string}>();
const {host, resolved, str, bool} = useInteractiveUiNode(() => props.node);

const variant = computed(() => asEnum(resolved.value.variant, ['default', 'secondary', 'outline', 'ghost', 'destructive'] as const, 'default'));
const sendsToModel = computed(() => Boolean(str('action') || str('prompt')));
const isDisabled = computed(() => bool('disabled') || (sendsToModel.value && host.disabled.value));

function onClick() {
	const setStmt = str('set');
	let nextState = host.state.value;
	if (setStmt) {
		const patch = evaluateStateUpdates(setStmt, host.state.value);
		if (Object.keys(patch).length > 0) {
			nextState = {...host.state.value, ...patch};
			host.updateState(patch, true);
		}
	}

	const action = str('action');
	const prompt = str('prompt');
	if ((!action && !prompt) || host.disabled.value) return;

	const rawPayload = props.node.props.payload ? resolveProps({payload: props.node.props.payload}, nextState).payload : undefined;
	const payload = rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload) ? (rawPayload as Record<string, unknown>) : undefined;
	host.action({action, label: str('label') || action, prompt: prompt || undefined, payload});
}
</script>
