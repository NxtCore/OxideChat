<template>
	<div class="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/40 p-4 lg:p-8" style="container-type: size">
		<div
			ref="frame"
			class="relative overflow-hidden rounded-lg"
			:class="{'cursor-crosshair touch-none select-none': selecting, transparency: transparent}"
			:style="{aspectRatio: `${result.width}/${result.height}`, width: `min(100cqw, ${(100 * result.width) / result.height}cqh)`}"
			data-testid="image-canvas"
			@pointerdown="begin"
			@pointermove="move"
			@pointerup="from = null"
		>
			<img
				v-for="(url, index) in urls"
				:key="index"
				:src="url"
				:alt="index === 0 ? alt : ''"
				draggable="false"
				class="absolute inset-0 h-full w-full object-contain"
			/>
			<span
				v-if="selecting && area"
				class="absolute rounded-sm outline-2 outline-primary shadow-[0_0_0_9999px_var(--artwork-dim)]"
				:style="{left: percent(area.x), top: percent(area.y), width: percent(area.width), height: percent(area.height)}"
				data-testid="image-area"
			/>
			<slot />
		</div>
	</div>
</template>

<script setup lang="ts">
import type {ImageArea, ImageResult} from '~/types/images';

const props = defineProps<{result: ImageResult; urls: string[]; alt: string; selecting: boolean; transparent: boolean}>();
const area = defineModel<ImageArea | null>('area', {required: true});

/** The largest box of the picture's shape that fits, so the area drawn on it matches the picture. */
const frame = ref<HTMLElement>();
const from = ref<{x: number; y: number} | null>(null);

const percent = (value: number) => `${value * 100}%`;

function pointOf(event: PointerEvent) {
	const box = frame.value!.getBoundingClientRect();
	const within = (value: number) => Math.min(1, Math.max(0, value));
	return {x: within((event.clientX - box.left) / box.width), y: within((event.clientY - box.top) / box.height)};
}

function begin(event: PointerEvent) {
	if (!props.selecting) return;
	frame.value!.setPointerCapture(event.pointerId);
	from.value = pointOf(event);
	area.value = null;
}

function move(event: PointerEvent) {
	if (!from.value) return;
	const to = pointOf(event);
	area.value = {x: Math.min(from.value.x, to.x), y: Math.min(from.value.y, to.y), width: Math.abs(to.x - from.value.x), height: Math.abs(to.y - from.value.y)};
}
</script>

<style scoped>
.transparency {
	background: repeating-conic-gradient(var(--artwork-shade) 0 25%, var(--artwork) 0 50%) 0 0 / 20px 20px;
}
</style>
