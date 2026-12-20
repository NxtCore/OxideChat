<template>
	<InteractiveChart
		:type="str('type') || 'bar'"
		:data="array('data')"
		:x-key="str('xKey') || undefined"
		:y-keys="yKeys"
		:title="str('title') || undefined"
		:unit="str('unit') || undefined"
	/>
</template>

<script setup lang="ts">
import {asString, type UiElementNode} from '~/utils/interactiveUi';
import InteractiveChart from '../InteractiveChart.vue';

const props = defineProps<{node: UiElementNode; path: string}>();
const {resolved, str, array} = useInteractiveUiNode(() => props.node);

const yKeys = computed(() => {
	const v = resolved.value.yKeys;
	return Array.isArray(v) ? v.map(item => asString(item)).filter(Boolean) : undefined;
});
</script>
