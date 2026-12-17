<template>
	<template v-if="chonk">
		<button
			v-if="familyComplete"
			type="button"
			class="absolute right-10 bottom-full flex items-end gap-0.5"
			:aria-label="store.getTranslation('easter_eggs.pet')"
			data-testid="easter-egg-family"
			@click="purr"
		>
			<ChonkCat kind="flash" asleep class="chonk-breathe h-4" />
			<span class="relative">
				<ChonkCat kind="nano" asleep class="chonk-breathe absolute -top-3 left-5 h-4" />
				<ChonkCat kind="le_chonk" :asleep="!streaming" :class="chonkClass" class="h-8" @animationend="settled = true" />
			</span>
			<span v-if="purring" class="absolute right-0 -top-6 rounded-full border border-border bg-card px-2 text-xs text-muted-foreground" data-testid="easter-egg-purr">
				{{ store.getTranslation('easter_eggs.purr') }}
			</span>
		</button>
		<ChonkCat
			v-else-if="chonk === 'le_chonk'"
			kind="le_chonk"
			:asleep="!streaming"
			:class="chonkClass"
			class="pointer-events-none absolute right-10 bottom-full h-8"
			@animationend="settled = true"
		/>
		<div v-else-if="chonk === 'nano' && wide" class="absolute top-1/2 left-full h-6 w-6 -translate-y-1/2 overflow-hidden" @pointerenter="duck">
			<ChonkCat kind="nano" display class="h-6 transition-transform duration-700 motion-reduce:transition-none" :class="peeking ? '-translate-x-1/2' : '-translate-x-full'" />
		</div>
		<ChonkCat v-if="zoomies" :key="zoomies" kind="flash" class="chonk-run pointer-events-none absolute -top-5 h-5" @animationend="zoomies = 0" />
	</template>
</template>

<script setup lang="ts">
import {useDebounceFn, useMediaQuery} from '@vueuse/core';
import ChonkCat from './ChonkCat.vue';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useModelStore} from '~/stores/modelStore';

const props = defineProps<{message: string}>();

const store = useMainStore();
const chatStore = useChatStore();
const modelStore = useModelStore();
const {enabled, familyComplete, meet} = useEasterEggs();

const chonk = computed(() => (enabled.value ? chonkOf(modelStore.selectedModel) : null));
const streaming = computed(() => chatStore.isStreaming);

const settled = ref(false);
const chonkClass = computed(() => (streaming.value ? 'chonk-twitch' : settled.value ? 'chonk-breathe' : 'chonk-settle'));
watch(chonk, () => (settled.value = false));

const wide = useMediaQuery('(min-width: 1024px)');
const peeking = ref(false);
const peekLater = useDebounceFn(() => (peeking.value = true), 4000);
function duck() {
	peeking.value = false;
	peekLater();
}
watch(() => props.message, duck);
watch(chonk, duck, {immediate: true});
watch(peeking, shown => shown && wide.value && chonk.value === 'nano' && meet('nano'));

const zoomies = ref(0);
watch(streaming, now => {
	if (now && chonk.value === 'flash') zoomies.value++;
});

const purring = ref(false);
const stopPurring = useDebounceFn(() => (purring.value = false), 1500);
function purr() {
	purring.value = true;
	stopPurring();
}
</script>
