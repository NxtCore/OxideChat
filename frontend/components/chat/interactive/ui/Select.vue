<template>
	<div class="space-y-1.5" :data-testid="bindKey ? `interactive-select-${bindKey}` : 'interactive-select'">
		<ShadLabel v-if="str('label')" class="text-xs font-medium text-foreground">{{ str('label') }}</ShadLabel>
		<ShadSelect :model-value="asString(bound)" @update:model-value="onChange">
			<ShadSelectTrigger class="w-full">
				<ShadSelectValue :placeholder="str('placeholder') || store.getTranslation('chat.interactive_ui.select_placeholder')" />
			</ShadSelectTrigger>
			<ShadSelectContent>
				<ShadSelectItem v-for="opt in options" :key="opt.value" :value="opt.value">
					{{ opt.label }}
				</ShadSelectItem>
			</ShadSelectContent>
		</ShadSelect>
	</div>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import {asString, type UiElementNode} from '~/utils/interactiveUi';

const props = defineProps<{node: UiElementNode; path: string}>();
const store = useMainStore();
const {str, array, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

const options = computed(() =>
	array('options')
		.map(item => {
			if (typeof item === 'string' || typeof item === 'number') {
				const s = String(item);
				return {value: s, label: s};
			}
			if (item && typeof item === 'object') {
				const rec = item as Record<string, unknown>;
				const value = asString(rec.value);
				return value ? {value, label: asString(rec.label, value)} : null;
			}
			return null;
		})
		.filter((item): item is {value: string; label: string} => item !== null && item.value.length > 0)
);

function onChange(val: unknown) {
	if (val != null) setBound(String(val), true);
}
</script>
