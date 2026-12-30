<template>
	<component :is="url ? 'a' : 'span'" :href="url || undefined" :target="url ? '_blank' : undefined" :rel="url ? 'noopener noreferrer' : undefined">
		<slot />
	</component>
</template>

<script setup lang="ts">
defineProps<{url: string | null}>();
</script>
