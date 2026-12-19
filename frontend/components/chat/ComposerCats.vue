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
			<ChonkCat v-if="!zoomies" kind="flash" asleep class="chonk-breathe h-4" />
			<span class="relative" :class="chonk === 'le_chonk' && !settled && !streaming ? 'chonk-settle' : ''" @animationend="onSettleEnd">
				<ChonkCat v-if="!(chonk === 'nano' && peeking)" kind="nano" asleep class="chonk-breathe absolute -top-1 left-7 h-4" />
				<ChonkCat kind="le_chonk" :asleep="chonk !== 'le_chonk' || !streaming" :class="chonk === 'le_chonk' && streaming ? 'chonk-twitch' : 'chonk-breathe'" class="h-8" />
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
			@animationend="onSettleEnd"
		/>
		<div
			v-if="chonk === 'nano'"
			class="absolute bottom-full h-6 w-8 overflow-hidden"
			:class="familyComplete ? 'left-10' : 'right-10'"
			@pointerenter="duck"
		>
			<ChonkCat
				kind="nano"
				display
				class="h-6 w-auto transition-transform duration-500 ease-out motion-reduce:transition-none"
				:class="peeking ? 'translate-y-0' : 'translate-y-full'"
			/>
		</div>
		<ChonkCat
			v-if="zoomies"
			:key="zoomies"
			kind="flash"
			running
			class="chonk-run pointer-events-none absolute bottom-full h-5 w-auto"
			:class="{'chonk-run-family': familyComplete}"
			@animationend="onZoomEnd"
		/>
	</template>
</template>

<script setup lang="ts">
import {useDebounceFn, usePreferredReducedMotion} from '@vueuse/core';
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
const reducedMotion = usePreferredReducedMotion();

const settled = ref(false);
const chonkClass = computed(() => (streaming.value ? 'chonk-twitch' : settled.value ? 'chonk-breathe' : 'chonk-settle'));
watch(chonk, () => (settled.value = false));

function onSettleEnd(event: AnimationEvent) {
	if (event.animationName === 'chonk-settle') settled.value = true;
}

const peeking = ref(false);
const peekLater = useDebounceFn(() => {
	if (chonk.value === 'nano') peeking.value = true;
}, 2500);
function duck() {
	peeking.value = false;
	if (chonk.value === 'nano') peekLater();
}
watch(() => props.message, duck);
watch(chonk, duck, {immediate: true});
watch(peeking, shown => shown && chonk.value === 'nano' && meet('nano'));

const zoomies = ref(0);
watch(chonk, () => (zoomies.value = 0));
watch(
	streaming,
	now => {
		if (!now || chonk.value !== 'flash') return;
		if (reducedMotion.value === 'reduce') {
			meet('flash');
			return;
		}
		zoomies.value++;
	},
	{immediate: true}
);
watch(reducedMotion, mode => {
	if (mode === 'reduce') zoomies.value = 0;
});

function onZoomEnd(event: AnimationEvent) {
	if (event.animationName === 'chonk-run' || event.animationName === 'chonk-run-family') zoomies.value = 0;
}

const purring = ref(false);
const stopPurring = useDebounceFn(() => (purring.value = false), 1500);
function purr() {
	purring.value = true;
	stopPurring();
}
</script>
