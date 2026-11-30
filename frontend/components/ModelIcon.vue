<template>
	<img v-if="icon" :src="icon" class="shrink-0 rounded-md bg-muted object-cover" :class="size" alt="" />
	<div v-else-if="providerIcon?.type === 'svg'" class="flex shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full" :class="size" v-html="sanitized(providerIcon.icon)" />
	<div v-else-if="providerIcon?.type === 'png'" class="flex shrink-0 items-center justify-center" :class="size">
		<img :src="providerIcon.icon" alt="" />
	</div>
	<Bot v-else-if="fallback" class="shrink-0" :class="size" />
</template>

<script lang="ts">
import {sanitizeSvg} from '~/composables/useMarkdown';

const cache = new Map<string, string>();

/** Provider icons come from the server as SVG text; each is sanitized once. */
function sanitized(svg: string): string {
	let html = cache.get(svg);
	if (html === undefined) {
		html = sanitizeSvg(svg);
		cache.set(svg, html);
	}
	return html;
}
</script>

<script setup lang="ts">
import {Bot} from 'lucide-vue-next';

const props = withDefaults(
	defineProps<{
		/** The model's own icon, which wins over its provider's. */
		icon?: string | null;
		provider?: string;
		modelId?: string;
		size?: string;
		/** Shows a generic icon when neither the model nor its provider has one. */
		fallback?: boolean;
	}>(),
	{icon: null, provider: undefined, modelId: undefined, size: 'h-5 w-5', fallback: true},
);

const iconStore = useIconsStore();
const providerIcon = computed(() => iconStore.getProviderIcon(props.provider, props.modelId));
</script>
