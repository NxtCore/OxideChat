<template>
	<div class="prose prose-sm dark:prose-invert mt-1 max-w-none text-xs text-inherit" v-html="html" />
</template>

<script setup lang="ts">
const props = defineProps<{body: string}>();
const {renderComplete} = useMarkdown();
const html = computed(() => renderComplete(props.body));
</script>
