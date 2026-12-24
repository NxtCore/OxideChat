<template>
	<section class="p-4">
		<h2 class="text-sm font-medium">{{ store.getTranslation('images.layers.title') }}</h2>
		<p class="mb-3 mt-1 text-xs text-muted-foreground">{{ store.getTranslation('images.layers.text') }}</p>
		<ul class="-mx-2">
			<li v-for="{layer, name} in frontFirst" :key="layer.id" class="flex items-center gap-2 rounded-md p-2 text-sm hover:bg-accent/60" data-testid="image-layer">
				<img
					:src="layer.url"
					alt=""
					class="h-10 w-14 shrink-0 rounded border border-border bg-white object-contain"
					:class="{'opacity-30': hidden.includes(layer.id)}"
				/>
				<span class="min-w-0 flex-1 truncate" :class="{'text-muted-foreground line-through': hidden.includes(layer.id)}">{{ name }}</span>
				<ShadButton
					variant="ghost"
					size="icon-sm"
					:aria-label="store.getTranslation('images.layers.download', {name})"
					:title="store.getTranslation('images.layers.download', {name})"
					@click="saveAs(layer.url, `${name}.png`)"
					><Download
				/></ShadButton>
				<ShadButton
					variant="ghost"
					size="icon-sm"
					:aria-label="store.getTranslation(hidden.includes(layer.id) ? 'images.show_part' : 'images.hide_part', {name})"
					@click="toggle(layer.id)"
				>
					<EyeOff v-if="hidden.includes(layer.id)" class="text-muted-foreground" /><Eye v-else />
				</ShadButton>
			</li>
		</ul>
	</section>
</template>

<script setup lang="ts">
import {Download, Eye, EyeOff} from 'lucide-vue-next';
import type {ImageLayer} from '~/types/images';
import {saveAs} from '~/utils/svgEdit';

const props = defineProps<{layers: ImageLayer[]}>();
const hidden = defineModel<string[]>('hidden', {required: true});

const store = useMainStore();

const frontFirst = computed(() =>
	props.layers
		.map((layer, index) => ({layer, name: layer.name ?? store.getTranslation(index === 0 ? 'images.layers.background' : 'images.layers.layer', {number: index})}))
		.reverse()
);

function toggle(id: string) {
	hidden.value = hidden.value.includes(id) ? hidden.value.filter(layer => layer !== id) : [...hidden.value, id];
}
</script>
