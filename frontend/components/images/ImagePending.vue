<template>
	<div
		class="relative overflow-hidden rounded-xl"
		:class="picture ? 'bg-white' : 'animate-pulse bg-muted motion-reduce:animate-none'"
		:style="{aspectRatio: (run.aspect_ratio ?? '1:1').replace(':', '/')}"
		role="status"
		data-testid="image-pending"
	>
		<img v-if="picture" :src="picture" alt="" class="h-full w-full object-contain" />
		<span class="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-md bg-background/90 px-1.5 py-0.5 text-xs tabular-nums text-foreground">
			<Loader2 class="h-3 w-3 animate-spin motion-reduce:animate-none" />{{ store.getTranslation(picture ? 'images.drawing' : 'images.creating') }} {{ elapsed }}
		</span>
	</div>
</template>

<script setup lang="ts">
import {Loader2} from 'lucide-vue-next';
import type {ImageRun} from '~/types/images';

const props = defineProps<{run: ImageRun; draft: string | null}>();

const store = useMainStore();
const now = useSharedSecondClock();
const picture = computed(() => (props.draft ? draftUrl(props.draft) : undefined));
const elapsed = computed(() => {
	const seconds = Math.max(0, Math.round((Number(now.value) - Date.parse(props.run.created_at)) / 1000));
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
});
</script>
