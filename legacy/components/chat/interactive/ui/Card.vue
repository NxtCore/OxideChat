<template>
	<ShadCard class="gap-3 py-4" data-testid="interactive-card">
		<ShadCardHeader v-if="str('title') || str('description')" class="px-4 py-0">
			<ShadCardTitle v-if="str('title')" class="text-base">{{ str('title') }}</ShadCardTitle>
			<ShadCardDescription v-if="str('description')">{{ str('description') }}</ShadCardDescription>
		</ShadCardHeader>
		<ShadCardContent class="space-y-3 px-4 py-0">
			<InteractiveUiChildren :nodes="node.children" :path="path" />
		</ShadCardContent>
	</ShadCard>
</template>

<script setup lang="ts">
import type {UiElementNode} from '~/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren.vue';

const props = defineProps<{node: UiElementNode; path: string}>();
const {str} = useInteractiveUiNode(() => props.node);
</script>
