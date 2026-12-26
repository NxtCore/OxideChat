<template>
	<span class="flex items-center gap-1.5 rounded-md bg-background/90 px-1.5 py-0.5 text-xs tabular-nums text-foreground" data-testid="image-creating">
		<Loader2 class="h-3 w-3 animate-spin motion-reduce:animate-none" />{{ store.getTranslation('images.creating') }} {{ elapsed }}
	</span>
</template>

<script setup lang="ts">
import {Loader2} from 'lucide-vue-next';
import type {ImageRun} from '~/types/images';

const props = defineProps<{run: ImageRun}>();

const store = useMainStore();
const now = useSharedSecondClock();
const elapsed = computed(() => {
	const seconds = Math.max(0, Math.round((Number(now.value) - Date.parse(props.run.created_at)) / 1000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
});
</script>
