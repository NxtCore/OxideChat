<template>
	<div class="min-h-screen bg-background text-foreground selection:bg-primary/20 font-sans lg:flex lg:h-[calc(100dvh-3rem)] lg:min-h-0 lg:flex-col">
		<div class="container mx-auto lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
			<AreaHeader
				:title="store.getTranslation('developer.title')"
				:description="store.getTranslation('developer.description')"
				:back-label="store.getTranslation('developer.back')"
				@back="goBack"
			/>

			<div class="grid w-full grid-cols-1 gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-4 lg:grid-rows-[minmax(0,1fr)] lg:gap-8">
				<aside class="w-full shrink-0 lg:w-64 lg:overflow-y-auto lg:pr-2">
					<ShadSelect :model-value="activeTab" @update:model-value="navigate">
						<ShadSelectTrigger class="w-full lg:hidden" data-testid="developer-nav-mobile">
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem v-for="tab in tabs" :key="tab.id" :value="tab.id">{{ store.getTranslation(tab.label) }}</ShadSelectItem>
							<ShadSelectItem v-if="store.hasPermission(ADMIN_DEVELOPER_VIEW)" value="gateway-admin">{{ store.getTranslation('developer.nav.gateway_admin') }}</ShadSelectItem>
						</ShadSelectContent>
					</ShadSelect>
					<nav class="hidden lg:block lg:space-y-1">
						<NuxtLink
							v-for="tab in tabs"
							:key="tab.id"
							:to="`/developer/${tab.id}`"
							class="flex shrink-0 items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-[15px] transition-all duration-200"
							:class="activeTab === tab.id ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'"
						>
							<component :is="tab.icon" class="h-4 w-4" />
							<span>{{ store.getTranslation(tab.label) }}</span>
						</NuxtLink>
						<NuxtLink
							v-if="store.hasPermission(ADMIN_DEVELOPER_VIEW)"
							to="/settings/gateway-admin"
							class="flex shrink-0 items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-[15px] text-muted-foreground transition-all duration-200 hover:bg-accent/50 hover:text-foreground lg:mt-6"
						>
							<ShieldCheck class="h-4 w-4" />
							<span>{{ store.getTranslation('developer.nav.gateway_admin') }}</span>
						</NuxtLink>
					</nav>
				</aside>

				<main class="min-w-0 lg:col-span-3 lg:overflow-y-auto lg:pr-2">
					<div class="animate-in fade-in slide-in-from-bottom-2 pb-2 duration-300">
						<NuxtPage />
					</div>
				</main>
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
import {ADMIN_DEVELOPER_VIEW} from '~/types/generated/permissions';
import {KeyRound, Link2, BarChart3, ScrollText, Bot, FlaskConical, Network, ShieldCheck} from 'lucide-vue-next';
import {useMainStore} from '@/stores';

definePageMeta({
	layout: 'developer',
});

const store = useMainStore();
const route = useRoute();
const router = useRouter();

const TABS = [
	{id: 'keys', label: 'developer.nav.keys', icon: KeyRound},
	{id: 'endpoints', label: 'developer.endpoints.title', icon: Link2},
	{id: 'usage', label: 'developer.nav.usage', icon: BarChart3},
	{id: 'logs', label: 'developer.nav.logs', icon: ScrollText},
	{id: 'models', label: 'developer.nav.models', icon: Bot},
	{id: 'playground', label: 'developer.nav.playground', icon: FlaskConical},
];

const tabs = computed(() => (store.hasPermission(ADMIN_DEVELOPER_VIEW) ? [...TABS, {id: 'gateway-models', label: 'developer.nav.gateway_models', icon: Network}] : TABS));

const activeTab = computed(() => route.path.match(/\/developer\/([^/]+)/)?.[1] ?? 'keys');

function navigate(tab: unknown) {
	router.push(tab === 'gateway-admin' ? '/settings/gateway-admin' : `/developer/${tab}`);
}

function goBack() {
	const returnPath = store.settingsReturnPath;
	store.settingsReturnPath = '/';
	router.push(returnPath === '/' || returnPath.startsWith('/chats/') ? returnPath : '/');
}

onMounted(() => {
	if (route.path === '/developer' || route.path === '/developer/') {
		router.replace('/developer/keys');
	}
});
</script>
