<template>
	<section class="space-y-4 rounded-lg border border-border bg-card p-5">
		<div v-if="title || $slots.actions" class="flex items-start justify-between gap-3">
			<div>
				<h3 class="text-base font-semibold text-foreground">{{ title }}</h3>
				<p v-if="description" class="text-sm text-muted-foreground">{{ description }}</p>
			</div>
			<slot name="actions" />
		</div>
		<slot />
	</section>
</template>

<script setup lang="ts">
defineProps<{title?: string; description?: string}>();
</script>
