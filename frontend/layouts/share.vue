<template>
	<BootScreen v-if="store.bootState !== 'online' || store.auth.loading" />
	<div v-else class="flex min-h-screen flex-col bg-background text-foreground">
		<header class="sticky top-0 z-20 border-b border-border bg-background/95 backdrop-blur">
			<div class="mx-auto flex h-14 max-w-4xl items-center justify-between gap-4 px-4">
				<div class="flex items-center gap-2.5 min-w-0">
					<img :src="store.appIcon" alt="" class="h-7 w-7 shrink-0 object-contain" />
					<span class="truncate text-sm font-semibold text-foreground">{{ store.appName }}</span>
					<span class="hidden rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs text-muted-foreground sm:inline-flex">
						{{ store.getTranslation('chat.share.viewer_readonly') }}
					</span>
				</div>
				<NuxtLink :to="store.auth.isAuthenticated ? '/' : '/auth/login'">
					<ShadButton size="sm" variant="outline">
						{{ store.auth.isAuthenticated ? store.getTranslation('chat.share.viewer_open_app', {app: store.appName}) : store.getTranslation('chat.share.viewer_sign_in') }}
					</ShadButton>
				</NuxtLink>
			</div>
		</header>
		<main class="flex-1">
			<slot />
		</main>
		<ShadToaster
			position="top-center"
			:visible-toasts="5"
			:toast-options="{
				descriptionClass: '!text-white',
			}"
		/>
	</div>
</template>

<script setup lang="ts">
import {useHead} from 'nuxt/app';
import {useMainStore} from '@/stores';
import 'vue-sonner/style.css';

const store = useMainStore();
const {checkAuth} = useBootAuth();

useHead({
	title: () => `${store.getTranslation('chat.share.viewer_badge')} · ${store.appName}`,
	link: () => [{rel: 'icon', href: store.appIcon}],
	bodyAttrs: {
		class: 'dark',
	},
});

onMounted(async () => {
	await checkAuth();
});
</script>
