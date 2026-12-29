<template>
	<article :aria-labelledby="`run-${run.id}`" data-testid="image-run">
		<div class="mb-3 flex items-start gap-4">
			<div class="min-w-0 flex-1">
				<h2 :id="`run-${run.id}`" class="line-clamp-2 max-w-[75ch] text-sm text-foreground">{{ run.prompt }}</h2>
				<p class="mt-1 flex flex-wrap gap-x-3 text-xs tabular-nums text-muted-foreground">
					<span v-if="run.model">{{ run.model.display_name }}</span>
					<span v-if="run.format.resolution">{{ run.format.resolution }}</span>
					<span v-if="run.cost !== null">{{ formatMoney(run.cost) }}</span>
					<time :datetime="run.created_at">{{ formatDateTime(run.created_at) }}</time>
				</p>
			</div>
			<div class="flex shrink-0 gap-1">
				<ShadButton variant="ghost" size="sm" data-testid="image-reuse" @click="$emit('reuse')"
					><RotateCcw />{{ store.getTranslation('images.reuse') }}</ShadButton
				>
				<ShadButton
					v-if="run.status !== 'running'"
					variant="ghost"
					size="icon-sm"
					:aria-label="store.getTranslation('images.delete')"
					:title="store.getTranslation('images.delete')"
					@click="$emit('remove')"
					><Trash2
				/></ShadButton>
			</div>
		</div>

		<p v-if="run.status === 'failed'" class="flex items-center gap-2 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm" role="alert">
			<AlertTriangle class="h-4 w-4 shrink-0 text-destructive" />{{ run.error ?? store.getTranslation('images.failed') }}
		</p>
		<div v-else class="grid grid-cols-2 gap-3 lg:grid-cols-4">
			<NuxtLink
				v-for="(result, index) in run.results"
				:key="result.id"
				:to="`/images/${result.id}`"
				class="group relative block overflow-hidden rounded-xl bg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
				:class="{'bg-artwork': result.kind === 'svg'}"
				:style="{aspectRatio: `${result.width}/${result.height}`}"
				data-testid="image-result"
			>
				<img
					:src="result.url"
					:alt="store.getTranslation('images.result_alt', {number: index + 1, prompt: run.prompt})"
					loading="lazy"
					class="h-full w-full object-contain transition-opacity group-hover:opacity-85"
				/>
				<span
					v-if="result.version_count > 1"
					class="absolute bottom-2 left-2 flex items-center gap-1 rounded-md bg-background/90 px-1.5 py-0.5 text-xs tabular-nums text-foreground"
				>
					<History class="h-3 w-3" />{{ store.getTranslation('images.version_count', {count: result.version_count}) }}
				</span>
			</NuxtLink>
			<template v-if="run.status === 'running'">
				<ImagePending v-for="index in run.count" :key="index" :run="run" :preview="index === 1 ? run.preview : null" />
			</template>
		</div>
		<p v-if="run.status === 'done' && run.error" class="mt-2 flex items-center gap-2 text-sm text-muted-foreground" role="status" data-testid="image-run-notice">
			<AlertTriangle class="h-4 w-4 shrink-0" />{{ run.error }}
		</p>
	</article>
</template>

<script setup lang="ts">
import {AlertTriangle, History, RotateCcw, Trash2} from 'lucide-vue-next';
import type {ImageRun} from '~/types/images';
import ImagePending from './ImagePending.vue';

defineProps<{run: ImageRun}>();
defineEmits<{reuse: []; remove: []}>();

const store = useMainStore();
</script>
