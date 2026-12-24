<template>
	<span class="flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden="true">
		<span class="rounded-[2px] border-[1.5px] border-current" :style="{aspectRatio: ratio.replace(':', '/'), [wide ? 'width' : 'height']: '14px'}" />
	</span>
</template>

<script setup lang="ts">
const props = defineProps<{ratio: string}>();

const wide = computed(() => {
	const [width = 1, height = 1] = props.ratio.split(':').map(Number);
	return width >= height;
});
</script>
