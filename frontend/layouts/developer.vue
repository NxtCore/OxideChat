<template>
	<SkipLink />
	<main v-if="store.bootState !== 'online' || store.auth.loading || !store.i18nReady" id="main-content" tabindex="-1">
		<BootScreen />
	</main>
	<div v-else class="container mx-auto flex max-w-12xl flex-1 flex-col p-3 pb-6 lg:max-h-dvh lg:overflow-y-hidden lg:p-6">
		<slot />
	</div>
	<ShadToaster
		position="top-center"
		:visible-toasts="5"
		:toast-options="{
			descriptionClass: '!text-foreground/80',
			class: 'bg-background border-border text-foreground',
		}"
	/>
</template>

<script setup lang="ts">
import {useHead} from 'nuxt/app';
import {useMainStore} from '@/stores';
import 'vue-sonner/style.css';

const store = useMainStore();

useHead({
	bodyAttrs: {
		class: 'dark',
	},
});

const route = useRoute();
const {checkAuth} = useBootAuth();

watch(
	() => route.path,
	async () => {
		await checkAuth();
	}
);

onMounted(async () => {
	await checkAuth();
});
</script>
