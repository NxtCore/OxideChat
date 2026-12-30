<template>
	<InteractiveUiChildren :nodes="node.children" :path="path" />
</template>

<script setup lang="ts">
import type {UiElementNode} from '~/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren.vue';

defineProps<{node: UiElementNode; path: string}>();
</script>
