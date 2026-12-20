<template>
	<div class="space-y-1.5" :data-testid="bindKey ? `interactive-segmented-${bindKey}` : 'interactive-segmented'">
		<ShadLabel v-if="str('label')" class="text-xs font-medium text-foreground">{{ str('label') }}</ShadLabel>
		<div class="inline-flex max-w-full flex-wrap items-center gap-1 rounded-lg bg-muted p-1" role="radiogroup" :aria-label="str('label') || undefined">
			<button
				v-for="opt in options"
				:key="opt.value"
				type="button"
				role="radio"
				:aria-checked="selected === opt.value"
				class="rounded-md px-3 py-1 text-xs font-medium transition-colors"
				:class="selected === opt.value ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
				:data-testid="`interactive-segmented-option-${opt.value}`"
				@click="setBound(opt.value, true)"
			>
				{{ opt.label }}
			</button>
		</div>
	</div>
</template>

<script setup lang="ts">
import {asString, normalizeOptions, type UiElementNode} from '~/utils/interactiveUi';

const props = defineProps<{node: UiElementNode; path: string}>();
const {str, array, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

const options = computed(() => normalizeOptions(array('options')));
const selected = computed(() => {
	const current = asString(bound.value);
	return current || options.value[0]?.value || '';
});
</script>
