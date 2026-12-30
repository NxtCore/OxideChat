<template>
	<SkipLink />
	<!-- Boot screen: server loading, auth resolving, or chat data not yet ready -->
	<main v-if="store.bootState !== 'online' || !store.i18nReady || store.auth.loading || (store.auth.isAuthenticated ? !chatStore.initialized : !router.currentRoute.value.path.startsWith('/auth/'))" id="main-content" tabindex="-1">
		<BootScreen />
	</main>
	<!-- Auth pages: server up, session confirmed as unauthenticated -->
	<main v-else-if="!store.auth.isAuthenticated" id="main-content" tabindex="-1">
		<slot />
	</main>
	<!-- Full app: everything ready -->
	<ShadSidebarProvider v-else class="flex h-screen overflow-hidden w-full">
		<AppSidebar @open-search="searchOpen = true" />
		<ShadSidebarInset class="flex-1 flex flex-col min-w-0">
			<header class="flex items-center gap-2 px-3 py-2 border-b border-border md:hidden shrink-0">
				<ShadSidebarTrigger class="h-8 w-8" />
				<span class="truncate text-sm font-semibold">{{ store.appName }}</span>
				<div id="mobile-header-actions" class="ml-auto shrink-0" />
			</header>
			<div class="flex-1 min-h-0">
				<slot />
			</div>
		</ShadSidebarInset>
		<ChatShortcutsHelpDialog v-model:open="shortcutsHelpOpen" />
		<ChatSearchModal v-model:open="searchOpen" />
	</ShadSidebarProvider>
	<ShadToaster
		position="top-center"
		:visible-toasts="5"
		:toast-options="{
			descriptionClass: 'text-popover-foreground',
		}"
	/>
</template>

<script setup lang="ts">
import {useMainStore} from '@/stores';
import {useChatStore} from '@/stores/chatStore';
import 'vue-sonner/style.css';

const store = useMainStore();

const chatStore = useChatStore();
const route = useRoute();
const router = useRouter();
const {checkAuth} = useBootAuth();
const {helpOpen: shortcutsHelpOpen, searchOpen} = useChatShortcuts();

watch(
	() => route.path,
	async () => {
		await checkAuth();
	}
);

onMounted(async () => {
	const authResult = await checkAuth();
	if (!authResult?.authenticated || (route.meta.layout && route.meta.layout !== 'default')) return;
	if (chatStore.initialized) {
		chatStore.refreshSharedData();
		return;
	}
	const routeChatId = typeof route.params.id === 'string' && route.path.startsWith('/chats/') ? route.params.id : null;
	await chatStore.init({initialChatId: routeChatId});
});
</script>
