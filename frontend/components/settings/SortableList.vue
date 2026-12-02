<template>
	<div ref="container" class="space-y-2">
		<div v-for="(item, index) in items" :key="itemKey(item)">
			<slot :item="item" :index="index" />
		</div>
	</div>
</template>

<script setup lang="ts" generic="T">
import {moveArrayElement, useSortable} from '@vueuse/integrations/useSortable';

/** A list whose rows can be dragged into a new order by an element with the `drag-handle` class, by mouse or touch. */
const props = defineProps<{items: T[]; itemKey: (item: T) => string; disabled?: boolean}>();

const container = ref<HTMLElement | null>(null);
const sortable = useSortable(container, props.items, {
	handle: '.drag-handle',
	animation: 150,
	disabled: Boolean(props.disabled),
	onUpdate: (event: {oldIndex?: number; newIndex?: number}) => moveArrayElement(props.items, event.oldIndex ?? 0, event.newIndex ?? 0, event as never),
});

watch(
	() => props.disabled,
	disabled => sortable.option('disabled', Boolean(disabled))
);
</script>
