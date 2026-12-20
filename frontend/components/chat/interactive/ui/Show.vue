<template>
	<InteractiveUiChildren v-if="visible" :nodes="node.children" :path="path" />
</template>

<script setup lang="ts">
import {isTruthy, type UiElementNode} from '~/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren.vue';

const props = defineProps<{node: UiElementNode; path: string}>();
const {resolved} = useInteractiveUiNode(() => props.node);

const visible = computed(() => isTruthy(resolved.value.when));
</script>
