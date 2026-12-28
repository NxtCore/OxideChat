<template>
	<InteractiveTable :columns="array('columns')" :rows="array('rows')" :sortable="bool('sortable')" :searchable="bool('searchable')" :caption="str('caption') || undefined" />
</template>

<script setup lang="ts">
import type {UiElementNode} from '~/utils/interactiveUi';
import InteractiveTable from '../InteractiveTable.vue';

const props = defineProps<{node: UiElementNode; path: string}>();
const {str, bool, array} = useInteractiveUiNode(() => props.node);
</script>
