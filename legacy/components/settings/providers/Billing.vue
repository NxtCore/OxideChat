<template>
	<div class="space-y-5">
		<SettingsProvidersSection :title="t('billing.title')" :description="overview ? store.getTranslation(billingStatusKey(overview)) : t('billing.local_only')">
			<template v-if="overview?.is_enabled" #actions>
				<ShadButton variant="outline" size="sm" :disabled="loading" @click="refresh">
					<Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
					<RotateCw v-else class="h-4 w-4" />
					{{ t('billing.refresh') }}
				</ShadButton>
			</template>
			<div v-if="overview" class="grid gap-3 sm:grid-cols-2">
				<div class="rounded-lg border border-border p-4">
					<p class="text-xs text-muted-foreground">{{ t('billing.provider_reported') }}</p>
					<p class="mt-1 text-lg font-semibold">{{ upstreamSummary(overview, store.getTranslation) || '—' }}</p>
					<p v-if="upstreamDetail(overview, store.getTranslation)" class="text-xs text-muted-foreground">{{ upstreamDetail(overview, store.getTranslation) }}</p>
					<div v-if="overview.upstream?.limit_amount != null" class="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
						<div class="h-full rounded-full bg-primary" :style="{width: billingProgress(overview) + '%'}" />
					</div>
					<p class="mt-2 text-xs text-muted-foreground">
						{{ overview.last_synced_at ? t('billing.updated', {time: store.formatDate(overview.last_synced_at, 'L LT')}) : t('billing.never_updated') }}
						<span v-if="overview.is_stale" class="ml-1 rounded-full bg-destructive/10 px-2 py-0.5 font-medium text-destructive">{{ t('billing.stale') }}</span>
					</p>
				</div>
				<div class="rounded-lg border border-border p-4">
					<p class="text-xs text-muted-foreground">{{ t('billing.local_tracked') }}</p>
					<p class="mt-1 text-lg font-semibold">{{ t('billing.local_month', {amount: formatCurrency(overview.local.spent_amount, overview.local.currency)}) }}</p>
				</div>
			</div>
		</SettingsProvidersSection>

		<SettingsProvidersSection v-if="kind === 'OPENROUTER'" :title="t('billing.management_key')" :description="t('billing.management_key_hint')">
			<ShadInput id="billing-key" v-model="credential" type="password" autocomplete="off" :aria-label="t('billing.management_key')" :placeholder="hasCredential ? '••••••••' : ''" data-testid="provider-billing-key" />
			<div class="flex flex-wrap gap-2">
				<ShadButton v-if="!overview?.is_enabled" variant="outline" size="sm" :disabled="loading" data-testid="provider-billing-enable" @click="enable">{{ t('billing.enable') }}</ShadButton>
				<ShadButton v-if="hasCredential || overview?.is_enabled" variant="outline" size="sm" class="text-destructive" @click="remove">{{ t('billing.remove') }}</ShadButton>
			</div>
		</SettingsProvidersSection>
	</div>
</template>

<script setup lang="ts">
import {Loader2, RotateCw} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useProviderBillingStore} from '~/stores/providerBillingStore';
import {SETTINGS_FORM_KEY} from '~/composables/useSettingsForm';
import type {ProviderKind} from '~/types/generated/ProviderKind';

const props = defineProps<{providerId: string; kind: ProviderKind}>();
const store = useMainStore();
const billingStore = useProviderBillingStore();
const t = (key: string, params?: Record<string, string | number>) => store.getTranslation(`settings.providers.${key}`, params);

const credential = ref('');
const hasCredential = ref(false);
const overview = computed(() => billingStore.overviews[props.providerId]);
const loading = computed(() => Boolean(billingStore.states[props.providerId]?.loading));

inject(SETTINGS_FORM_KEY)?.register({
	isDirty: () => credential.value.trim().length > 0,
	reset: () => (credential.value = ''),
	save: async () => {
		await billingStore.updateProviderBilling(props.providerId, {credential: credential.value.trim()});
		credential.value = '';
		hasCredential.value = true;
		await refresh();
	},
});

async function refresh() {
	try {
		const billing = await billingStore.refreshProviderBilling(props.providerId);
		if (billing.status === 'UPSTREAM_ERROR' || billing.status === 'UNAUTHORIZED' || billing.status === 'NOT_CONFIGURED') store.toast(t('billing.refresh_failed'), {type: 'error'});
	} catch (error: any) {
		store.toast(t('billing.refresh_failed'), {type: 'error', description: error?.message});
	}
}

async function enable() {
	try {
		await billingStore.updateProviderBilling(props.providerId, {});
		await refresh();
	} catch (error: any) {
		store.toast(t('save_error'), {type: 'error', description: error?.message});
	}
}

async function remove() {
	try {
		await billingStore.removeProviderBilling(props.providerId);
		credential.value = '';
		await billingStore.fetchBillingOverviews();
		hasCredential.value = false;
		store.toast(t('billing.removed'), {type: 'success'});
	} catch (error: any) {
		store.toast(t('save_error'), {type: 'error', description: error?.message});
	}
}

onMounted(async () => {
	billingStore.fetchBillingOverviews();
	if (props.kind !== 'OPENROUTER') return;
	try {
		hasCredential.value = (await billingStore.fetchProviderBilling(props.providerId)).has_billing_credential;
	} catch (error: any) {
		if (error?.status !== 404) console.error('Failed to load billing configuration:', error);
	}
});
</script>
