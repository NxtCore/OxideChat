<template>
	<form class="space-y-3" data-testid="interactive-form" @submit.prevent="onSubmit">
		<InteractiveUiChildren :nodes="node.children" :path="path" />
		<div class="flex flex-wrap items-center gap-2 pt-1">
			<ShadButton type="submit" size="sm" :disabled="host.disabled.value" data-testid="interactive-form-submit">
				{{ str('submitLabel') || store.getTranslation('chat.interactive_ui.submit') }}
			</ShadButton>
			<ShadButton v-if="str('resetLabel')" type="button" variant="outline" size="sm" data-testid="interactive-form-reset" @click="onReset">
				{{ str('resetLabel') }}
			</ShadButton>
		</div>
	</form>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import {isSafeStateKey, type UiElementNode, type UiNode} from '~/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren.vue';

const props = defineProps<{node: UiElementNode; path: string}>();
const store = useMainStore();
const {host, str} = useInteractiveUiNode(() => props.node);

function boundKeys(nodes: UiNode[], keys = new Set<string>()): Set<string> {
	for (const child of nodes) {
		if (child.kind !== 'element') continue;
		const bind = child.props.bind;
		if (bind?.kind === 'literal' && typeof bind.value === 'string' && isSafeStateKey(bind.value)) keys.add(bind.value);
		boundKeys(child.children, keys);
	}
	return keys;
}

function pick(source: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const key of boundKeys(props.node.children)) {
		if (Object.hasOwn(source, key)) out[key] = source[key];
	}
	return out;
}

function onSubmit() {
	if (host.disabled.value) return;
	const action = str('action', 'submit');
	host.action({action, label: str('submitLabel') || action, payload: pick(host.state.value)});
}

function onReset() {
	const patch = pick(host.initialState.value);
	if (Object.keys(patch).length > 0) host.updateState(patch, true);
}
</script>
