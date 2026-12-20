<template>
	<ShadCollapsible :open="isOpen" class="overflow-hidden rounded-lg border border-border bg-card" data-testid="interactive-accordion" @update:open="onToggle">
		<ShadCollapsibleTrigger
			class="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted/50"
			data-testid="interactive-accordion-trigger"
		>
			<span class="truncate">{{ str('title') }}</span>
			<ChevronDown class="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200" :class="isOpen ? 'rotate-180' : ''" />
		</ShadCollapsibleTrigger>
		<ShadCollapsibleContent>
			<div class="space-y-3 border-t border-border px-3.5 py-3">
				<InteractiveUiChildren :nodes="node.children" :path="path" />
			</div>
		</ShadCollapsibleContent>
	</ShadCollapsible>
</template>

<script setup lang="ts">
import {ChevronDown} from 'lucide-vue-next';
import type {UiElementNode} from '~/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren.vue';

const props = defineProps<{node: UiElementNode; path: string}>();
const {str, bool, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

const localOpen = ref(bool('defaultOpen'));
const isOpen = computed(() => (bindKey.value && bound.value !== undefined ? Boolean(bound.value) : localOpen.value));

function onToggle(open: boolean) {
	localOpen.value = open;
	if (bindKey.value) setBound(open, true);
}
</script>
