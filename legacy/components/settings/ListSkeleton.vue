<template>
	<div :class="divided ? 'divide-y divide-border rounded-lg border border-border bg-card' : 'space-y-2'" data-testid="list-skeleton">
		<div v-for="n in rows" :key="n" class="flex items-center gap-4 px-4 py-3" :class="divided ? '' : 'rounded-lg border border-border bg-card'">
			<ShadSkeleton v-if="icon" class="h-10 w-10 shrink-0 rounded-md" />
			<div class="min-w-0 flex-1 space-y-2">
				<ShadSkeleton class="h-4 w-1/3" />
				<ShadSkeleton class="h-3 w-2/3" />
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{rows?: number; divided?: boolean; icon?: boolean}>(), {rows: 4, divided: false, icon: true});
</script>
