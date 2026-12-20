<template>
	<div v-if="siblingCount > 1" class="flex items-center gap-1 text-xs text-muted-foreground select-none">
		<ShadButton
			type="button"
			variant="ghost"
			size="icon-xs"
			class="text-muted-foreground hover:text-foreground"
			aria-label="Previous version"
			:disabled="currentIndex <= 1"
			@click="navigate('prev')"
		>
			<ChevronLeft class="h-3 w-3" aria-hidden="true" />
		</ShadButton>
		<span class="min-w-[3rem] text-center text-xs tabular-nums"> {{ currentIndex }} / {{ siblingCount }} </span>
		<ShadButton
			type="button"
			variant="ghost"
			size="icon-xs"
			class="text-muted-foreground hover:text-foreground"
			aria-label="Next version"
			:disabled="currentIndex >= siblingCount"
			@click="navigate('next')"
		>
			<ChevronRight class="h-3 w-3" aria-hidden="true" />
		</ShadButton>
	</div>
</template>

<script setup lang="ts">
import {ChevronLeft, ChevronRight} from 'lucide-vue-next';

const props = defineProps<{
	messageId: string;
	currentIndex: number;
	siblingCount: number;
}>();

const emit = defineEmits<{
	navigate: [direction: 'prev' | 'next'];
}>();

function navigate(direction: 'prev' | 'next') {
	emit('navigate', direction);
}
</script>
