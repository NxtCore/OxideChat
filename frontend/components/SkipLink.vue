<script setup lang="ts">
const props = withDefaults(
	defineProps<{
		target?: string;
		label?: string;
	}>(),
	{
		target: '#main-content',
		label: undefined,
	}
);

const store = useMainStore();
const text = computed(() => {
	if (props.label) return props.label;
	const translated = store.getTranslation('accessibility.skip_to_content');
	return translated === 'accessibility.skip_to_content' ? 'Skip to main content' : translated;
});
</script>

<template>
	<a
		:href="target"
		class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-lg focus:ring-2 focus:ring-ring focus:outline-none"
	>
		{{ text }}
	</a>
</template>
