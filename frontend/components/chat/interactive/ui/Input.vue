<template>
	<div class="space-y-1.5" :data-testid="bindKey ? `interactive-input-${bindKey}` : 'interactive-input'">
		<ShadLabel v-if="str('label')" class="text-xs font-medium text-foreground">{{ str('label') }}</ShadLabel>
		<ShadTextarea
			v-if="bool('multiline')"
			:model-value="value"
			:placeholder="str('placeholder') || undefined"
			rows="3"
			@update:model-value="onChange"
			@blur="onBlur"
		/>
		<ShadInput v-else :type="type" :model-value="value" :placeholder="str('placeholder') || undefined" @update:model-value="onChange" @blur="onBlur" />
	</div>
</template>

<script setup lang="ts">
import {asEnum, type UiElementNode} from '~/utils/interactiveUi';

const props = defineProps<{node: UiElementNode; path: string}>();
const {resolved, str, bool, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

const type = computed(() => asEnum(resolved.value.type, ['text', 'number', 'email', 'date'] as const, 'text'));
const value = computed(() => (bound.value == null ? '' : String(bound.value)));

function onChange(val: string | number) {
	if (type.value === 'number') {
		if (String(val).trim() === '') return setBound(null, false);
		const n = Number(val);
		if (Number.isFinite(n)) setBound(n, false);
	} else {
		setBound(String(val), false);
	}
}

function onBlur() {
	if (bound.value !== undefined) setBound(bound.value, true);
}
</script>
