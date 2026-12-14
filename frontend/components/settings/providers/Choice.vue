<template>
	<button
		type="button"
		role="radio"
		:aria-checked="selected"
		:data-state="selected ? 'checked' : 'unchecked'"
		class="flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
		:class="selected ? 'border-primary bg-primary/5' : 'border-border hover:bg-accent/40'"
		@click="emit('select')"
	>
		<span class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border" :class="selected ? 'border-primary' : 'border-muted-foreground/40'">
			<span v-if="selected" class="h-2 w-2 rounded-full bg-primary" />
		</span>
		<span class="min-w-0">
			<span class="flex items-center gap-2 text-sm font-medium text-foreground">
				<component :is="icon" v-if="icon" class="h-4 w-4 shrink-0" />
				{{ title }}
			</span>
			<span v-if="description" class="mt-0.5 block text-xs text-muted-foreground">{{ description }}</span>
		</span>
	</button>
</template>

<script setup lang="ts">
import type {Component} from 'vue';

defineProps<{selected: boolean; title: string; description?: string; icon?: Component}>();
const emit = defineEmits<{select: []}>();
</script>
