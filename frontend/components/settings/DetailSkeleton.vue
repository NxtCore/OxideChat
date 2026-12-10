<template>
	<div class="space-y-6" data-testid="detail-skeleton">
		<ShadSkeleton v-if="tabs" class="h-9 w-full max-w-md rounded-lg" />
		<div v-for="card in cards" :key="card" class="space-y-6 rounded-lg border border-border bg-card p-6">
			<div v-for="n in rows" :key="n" class="space-y-2">
				<ShadSkeleton class="h-4 w-1/4" />
				<ShadSkeleton class="h-9 w-full" />
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{tabs?: boolean; cards?: number; rows?: number}>(), {tabs: false, cards: 1, rows: 4});
</script>
