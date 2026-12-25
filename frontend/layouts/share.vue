<template>
	<SkipLink />
	<main v-if="store.bootState !== 'online' || store.auth.loading || !store.i18nReady" id="main-content" tabindex="-1">
		<BootScreen />
	</main>
	<div v-else class="flex min-h-screen flex-col bg-background text-foreground">
		<header class="sticky top-0 z-20 border-b border-border bg-background/95 backdrop-blur">
			<div class="mx-auto flex h-14 max-w-4xl items-center justify-between gap-4 px-4">
				<div class="flex min-w-0 items-center gap-2.5">
					<img :src="store.appIcon" alt="" class="h-7 w-7 shrink-0 object-contain" />
					<span class="truncate text-sm font-semibold text-foreground">{{ store.appName }}</span>
					<span class="hidden rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs text-muted-foreground sm:inline-flex">
						{{ store.getTranslation('chat.share.viewer_readonly') }}
					</span>
				</div>
				<ShadButton as-child size="sm" variant="outline">
					<NuxtLink :to="store.auth.isAuthenticated ? '/' : withRedirect('/auth/login', route.path)" data-testid="share-header-link">
						{{ store.auth.isAuthenticated ? store.getTranslation('chat.share.viewer_open_app', {app: store.appName}) : store.getTranslation('chat.share.viewer_sign_in') }}
					</NuxtLink>
				</ShadButton>
			</div>
		</header>
		<main id="main-content" tabindex="-1" class="flex-1">
			<slot />
		</main>
	</div>
	<ShadToaster
		position="top-center"
		:visible-toasts="5"
		:toast-options="{
			descriptionClass: '!text-white',
		}"
	/>
</template>

<script setup lang="ts">
import {useHead} from 'nuxt/app';
import {useMainStore} from '@/stores';
import 'vue-sonner/style.css';

const store = useMainStore();
const route = useRoute();
const {checkAuth} = useBootAuth();

useHead({
	bodyAttrs: {
		class: 'dark',
	},
});

onMounted(async () => {
	await checkAuth();
});
</script>
