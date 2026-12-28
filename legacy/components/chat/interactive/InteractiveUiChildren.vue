<template>
	<InteractiveUiNode v-for="(child, idx) in nodes" :key="`${path}-${idx}`" :node="child" :path="`${path}-${idx}`" />
</template>

<script setup lang="ts">
import type {UiNode} from '~/utils/interactiveUi';
import InteractiveUiNode from './InteractiveUiNode.vue';

defineProps<{nodes: UiNode[]; path: string}>();
</script>
