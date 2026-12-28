<template>
	<button type="button" :aria-expanded="open" data-testid="reasoning-toggle" @click="emit('toggle')">
		<span :class="live ? 'activity-shimmer' : ''">{{ title }}</span>
		<span v-if="live && elapsed" class="tabular-nums opacity-70">{{ elapsed }}</span>
		<span v-if="failed" class="text-destructive">{{ store.getTranslation('chat.activity.failed', {count: String(failed)}) }}</span>
		<ChevronRight v-if="steps.length" class="h-3.5 w-3.5 shrink-0 transition-transform duration-200" :class="open ? 'rotate-90' : ''" aria-hidden="true" />
		<slot />
	</button>
</template>

<script setup lang="ts">
import {ChevronRight} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import type {ActivityStep} from '~/utils/chatActivity';

defineProps<{
	open: boolean;
	title: string;
	live: boolean;
	elapsed: string | null;
	failed: number;
	steps: ActivityStep[];
}>();

const emit = defineEmits<{toggle: []}>();
const store = useMainStore();
</script>
