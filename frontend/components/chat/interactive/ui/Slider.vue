<template>
	<div class="space-y-2" :data-testid="bindKey ? `interactive-slider-${bindKey}` : 'interactive-slider'">
		<div class="flex items-center justify-between gap-2 text-sm">
			<ShadLabel v-if="str('label')" class="text-xs font-medium text-foreground">{{ str('label') }}</ShadLabel>
			<span class="text-xs font-semibold tabular-nums text-primary" :data-testid="bindKey ? `interactive-slider-value-${bindKey}` : undefined">
				{{ str('prefix') }}{{ value }}{{ str('suffix') }}
			</span>
		</div>
		<ShadSlider
			:model-value="[value]"
			:min="min"
			:max="max"
			:step="step"
			@update:model-value="vals => commit(vals, false)"
			@value-commit="vals => commit(vals, true)"
		/>
	</div>
</template>

<script setup lang="ts">
import {asNumber, type UiElementNode} from '~/utils/interactiveUi';

const props = defineProps<{node: UiElementNode; path: string}>();
const {str, num, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

const min = computed(() => num('min', 0));
const max = computed(() => Math.max(min.value, num('max', 100)));
const step = computed(() => {
	const s = num('step', 1);
	return s > 0 ? s : 1;
});
const value = computed(() => Math.min(max.value, Math.max(min.value, asNumber(bound.value ?? min.value, min.value))));

function commit(vals: number[] | undefined, immediate: boolean) {
	const next = vals?.[0];
	if (typeof next === 'number' && Number.isFinite(next)) setBound(next, immediate);
}
</script>
