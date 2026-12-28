<template>
	<div
		class="relative overflow-hidden rounded-xl"
		:class="preview ? 'bg-artwork' : 'animate-pulse bg-muted motion-reduce:animate-none'"
		:style="{aspectRatio: (run.format.aspect_ratio ?? '1:1').replace(':', '/')}"
		role="status"
		data-testid="image-pending"
	>
		<img v-if="preview" :src="svgUrl(preview)" alt="" class="h-full w-full object-contain" data-testid="image-preview" />
		<ImageCreating :run="run" class="absolute bottom-2 left-2" />
	</div>
</template>

<script setup lang="ts">
import ImageCreating from './ImageCreating.vue';
import type {ImageRun} from '~/types/images';
import {svgUrl} from '~/utils/svgEdit';

defineProps<{run: ImageRun; preview?: string | null}>();
</script>
