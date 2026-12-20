<template>
	<label class="flex cursor-pointer items-start gap-2.5 rounded-md py-1" :data-testid="bindKey ? `interactive-checkbox-${bindKey}` : 'interactive-checkbox'">
		<ShadCheckbox class="mt-0.5" :model-value="Boolean(bound)" @update:model-value="val => setBound(val === true, true)" />
		<span class="space-y-0.5 leading-tight">
			<span v-if="str('label')" class="block text-sm font-medium text-foreground">{{ str('label') }}</span>
			<span v-if="str('description')" class="block text-xs text-muted-foreground">{{ str('description') }}</span>
		</span>
	</label>
</template>

<script setup lang="ts">
import type {UiElementNode} from '~/utils/interactiveUi';

const props = defineProps<{node: UiElementNode; path: string}>();
const {str, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);
</script>
