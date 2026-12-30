<template>
	<button
		type="button"
		:aria-pressed="selected"
		class="rounded-lg border p-3 text-left transition-colors hover:bg-accent/50 disabled:cursor-not-allowed disabled:opacity-60"
		:class="selected ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border bg-card'"
	>
		<p class="text-sm font-medium text-foreground">{{ title }}</p>
		<p v-if="hint" class="mt-0.5 text-xs text-muted-foreground">{{ hint }}</p>
	</button>
</template>

<script setup lang="ts">
defineProps<{title: string; hint?: string; selected?: boolean}>();
</script>
