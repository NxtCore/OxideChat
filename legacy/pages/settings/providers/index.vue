<template>
	<SettingsPage :title="t('title')" :description="t('description')">
		<template #actions>
			<ShadButton size="sm" data-testid="provider-add" @click="router.push('/settings/providers/new')">
				<Plus class="h-4 w-4" />
				{{ t('add_provider') }}
			</ShadButton>
		</template>

		<div class="mb-3 flex flex-wrap items-center gap-3">
			<div class="relative w-full sm:w-80">
				<Search class="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
				<ShadInput v-model="search" type="search" class="pl-9" :placeholder="t('list.search')" :aria-label="t('list.search')" data-testid="provider-search" />
			</div>
			<ShadTabs v-model="filter">
				<ShadTabsList>
					<ShadTabsTrigger v-for="option in FILTERS" :key="option" :value="option" :data-testid="`provider-filter-${option}`">
						{{ t(`list.filter_${option}`) }}
						<span class="ml-1 text-muted-foreground">{{ counts[option] }}</span>
					</ShadTabsTrigger>
				</ShadTabsList>
			</ShadTabs>
			<ShadButton v-if="billingIds.length" variant="outline" size="sm" class="ml-auto" :disabled="refreshingBilling" @click="refreshAllBilling">
				<Loader2 v-if="refreshingBilling" class="h-4 w-4 animate-spin" />
				<RotateCw v-else class="h-4 w-4" />
				{{ t('billing.refresh') }}
			</ShadButton>
		</div>

		<SettingsListSkeleton v-if="!loaded" />
		<div v-else-if="!providers.length" class="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-6 py-12 text-center" data-testid="provider-empty">
			<Network class="h-8 w-8 text-muted-foreground" />
			<p class="font-medium">{{ t('list.empty_title') }}</p>
			<p class="max-w-md text-sm text-muted-foreground">{{ t('list.empty_description') }}</p>
			<ShadButton size="sm" @click="router.push('/settings/providers/new')"><Plus class="h-4 w-4" />{{ t('add_provider') }}</ShadButton>
		</div>
		<div v-else class="overflow-hidden rounded-lg border border-border bg-card">
			<div class="hidden grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1.3fr)_4.5rem] gap-4 border-b border-border bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground md:grid">
				<span>{{ t('list.provider') }}</span>
				<span>{{ t('list.type') }}</span>
				<span>{{ t('list.spend') }}</span>
				<span class="text-right">{{ t('list.enabled') }}</span>
			</div>
			<div
				v-for="provider in visible"
				:key="provider.id"
				class="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-border px-4 py-3 last:border-0 hover:bg-accent/40 md:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1.3fr)_4.5rem]"
				:data-testid="`provider-row-${provider.kind}`"
				:data-provider="provider.name"
				@click="open(provider)"
			>
				<div class="flex min-w-0 items-center gap-3" :class="provider.is_enabled ? '' : 'opacity-60'">
					<div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted/60">
						<ModelIcon :provider="iconOf(provider)" size="h-[18px] w-[18px]" />
					</div>
					<div class="min-w-0">
						<NuxtLink :to="`/settings/providers/${provider.id}`" class="block truncate text-sm font-medium text-foreground hover:underline" @click.stop>{{ provider.name }}</NuxtLink>
						<p class="truncate font-mono text-xs text-muted-foreground">{{ providerHost(provider.base_url) }}</p>
					</div>
				</div>
				<div class="hidden min-w-0 md:block" :class="provider.is_enabled ? '' : 'opacity-60'">
					<span class="inline-flex rounded-md border border-border px-1.5 py-0.5 text-xs font-medium">{{ typeLabel(provider) }}</span>
					<p class="mt-1 truncate text-xs text-muted-foreground">{{ chatLabel(provider) }}</p>
				</div>
				<div class="hidden min-w-0 text-sm md:block">
					<template v-if="billing[provider.id]">
						<p class="truncate">{{ upstreamSummary(billing[provider.id], store.getTranslation) || t('billing.local_month', {amount: formatCurrency(billing[provider.id].local.spent_amount, billing[provider.id].local.currency)}) }}</p>
						<div v-if="billing[provider.id].upstream?.limit_amount != null" class="mt-1.5 h-1 w-28 overflow-hidden rounded-full bg-muted">
							<div class="h-full rounded-full bg-primary" :style="{width: billingProgress(billing[provider.id]) + '%'}" />
						</div>
						<p v-else-if="billing[provider.id].upstream" class="truncate text-xs text-muted-foreground">
							{{ t('billing.local_month', {amount: formatCurrency(billing[provider.id].local.spent_amount, billing[provider.id].local.currency)}) }}
						</p>
					</template>
					<span v-else class="text-muted-foreground">—</span>
				</div>
				<div class="flex items-center justify-end gap-2" @click.stop>
					<ShadSwitch
						:model-value="provider.is_enabled"
						:aria-label="t('list.enabled')"
						:data-testid="`provider-enabled-${provider.id}`"
						@update:model-value="(value: boolean) => toggle(provider, value)"
					/>
					<ChevronRight class="hidden h-4 w-4 text-muted-foreground md:block" />
				</div>
			</div>
			<p v-if="!visible.length" class="px-4 py-8 text-center text-sm text-muted-foreground">{{ t('list.no_match') }}</p>
		</div>
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.providers', titleFallback: 'Providers'});

import {ChevronRight, Loader2, Network, Plus, RotateCw, Search} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useProviderBillingStore} from '~/stores/providerBillingStore';
import type {ProviderResponse} from '~/types/generated/ProviderResponse';
import {KIND_CHAT_PROTOCOL} from '~/types/generated/protocols';
import {billingProgress, upstreamSummary} from '~/utils/providerBilling';
import {hostedTemplateOf, providerHost} from '~/utils/providerTemplates';

const FILTERS = ['all', 'enabled', 'disabled'] as const;

const store = useMainStore();
const router = useRouter();
const billingStore = useProviderBillingStore();
const t = (key: string, params?: Record<string, string | number>) => store.getTranslation(`settings.providers.${key}`, params);

const providers = ref<ProviderResponse[]>([]);
const loaded = ref(false);
const search = ref('');
const filter = ref<(typeof FILTERS)[number]>('all');

const billing = computed(() => billingStore.overviews);
const billingIds = computed(() => providers.value.filter(provider => billing.value[provider.id]?.is_enabled).map(provider => provider.id));
const refreshingBilling = computed(() => billingIds.value.some(id => billingStore.states[id]?.loading));

const counts = computed(() => ({
	all: providers.value.length,
	enabled: providers.value.filter(provider => provider.is_enabled).length,
	disabled: providers.value.filter(provider => !provider.is_enabled).length,
}));

const visible = computed(() => {
	const query = search.value.trim().toLowerCase();
	return providers.value
		.filter(provider => filter.value === 'all' || provider.is_enabled === (filter.value === 'enabled'))
		.filter(provider => !query || [provider.name, provider.base_url, provider.kind, provider.vendor ?? ''].some(value => value.toLowerCase().includes(query)));
});

const iconOf = (provider: ProviderResponse) => hostedTemplateOf(provider)?.icon ?? (provider.kind === 'BEDROCK' ? 'bedrock' : (provider.vendor ?? provider.name));

function typeLabel(provider: ProviderResponse): string {
	if (hostedTemplateOf(provider)) return t('list.type_hosted');
	if (provider.google_auth) return t('list.type_cloud');
	return t(`kind_${provider.kind}`).replace(/\s*\(.*\)$/, '');
}

function chatLabel(provider: ProviderResponse): string {
	const main = provider.chat_protocol ?? KIND_CHAT_PROTOCOL[provider.kind];
	const chat = [main, ...provider.protocols.filter(protocol => protocol !== main)].filter(Boolean);
	return chat.map(protocol => store.getTranslation(`developer.protocol.${protocol}`)).join(' · ') || t('protocols_none');
}

function open(provider: ProviderResponse) {
	router.push(`/settings/providers/${provider.id}`);
}

async function load() {
	try {
		providers.value = ((await adminProviders()) as ProviderResponse[]) ?? [];
	} catch (e) {
		console.error('Failed to load providers:', e);
	} finally {
		loaded.value = true;
	}
}

async function toggle(provider: ProviderResponse, enabled: boolean) {
	try {
		await saveProvider(provider.id, {is_enabled: enabled});
		provider.is_enabled = enabled;
		store.toast(t('toggling_provider_success'), {type: 'success'});
	} catch (e: any) {
		store.toast(t('save_error'), {type: 'error', description: e?.message});
	}
}

async function refreshAllBilling() {
	await Promise.all(billingIds.value.map(id => billingStore.refreshProviderBilling(id).catch(() => store.toast(t('billing.refresh_failed'), {type: 'error'}))));
}

onMounted(() => Promise.all([load(), billingStore.fetchBillingOverviews()]));
</script>
