import {View, Text} from 'nsh';
import {css} from '../../../lib/vue';
import SettingsProvidersSection from './Section';
import {ShadButton, ShadInput} from '../../../ui';
import {Loader2, RotateCw} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useProviderBillingStore} from '../../../stores/providerBillingStore';
import {SETTINGS_FORM_KEY} from '../../../composables/useSettingsForm';
import type {ProviderKind} from '../../../../frontend/types/generated/ProviderKind';
import {ref, computed, inject, onMounted} from '../../../lib/vue';
import {billingStatusKey, upstreamSummary, upstreamDetail, billingProgress} from '../../../utils/providerBilling';
import {formatCurrency} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsProvidersBilling(props: {providerId: string; kind: ProviderKind} & ComponentProps) {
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
			if (billing.status === 'UPSTREAM_ERROR' || billing.status === 'UNAUTHORIZED' || billing.status === 'NOT_CONFIGURED')
				store.toast(t('billing.refresh_failed'), {type: 'error'});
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

	return (
		<View class='shrink min-w-auto block space-y-5' classList={props.classList}>
			<SettingsProvidersSection
				title={t('billing.title')}
				description={overview.value ? store.getTranslation(billingStatusKey(overview.value)) : t('billing.local_only')}
				actionsSlot={
					overview.value?.is_enabled
						? () => (
								<ShadButton variant='outline' size='sm' disabled={loading.value} onClick={refresh}>
									<If when={loading.value} else={<RotateCw class='h-4 w-4' />}>
										<Loader2 class='h-4 w-4 animate-spin' />
									</If>
									<Text class='shrink min-w-auto'>{t('billing.refresh')}</Text>
								</ShadButton>
							)
						: undefined
				}
			>
				<If when={overview.value}>
					<View class='grid gap-3 sm:grid-cols-2'>
						<View class='shrink block rounded-lg border border-border p-4'>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('billing.provider_reported')}
							</Text>
							<Text class='mt-1 text-lg font-semibold' web={{element: 'p'}}>
								{upstreamSummary(overview.value, store.getTranslation) || '—'}
							</Text>
							<If when={upstreamDetail(overview.value, store.getTranslation)}>
								<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
									{upstreamDetail(overview.value, store.getTranslation)}
								</Text>
							</If>
							<If when={overview.value.upstream?.limit_amount != null}>
								<View class='block mt-2 h-1.5 overflow-hidden rounded-full bg-muted'>
									<View class='block h-full rounded-full bg-primary' style={css({width: billingProgress(overview.value) + '%'})} />
								</View>
							</If>
							<Text class='mt-2 text-xs text-muted-foreground' web={{element: 'p'}}>
								{overview.value.last_synced_at
									? t('billing.updated', {time: store.formatDate(overview.value.last_synced_at, 'L LT')})
									: t('billing.never_updated')}{' '}
								<If when={overview.value.is_stale}>
									<>
										<View class='h-0 w-1' />
										<Text class='rounded-full bg-destructive/10 px-2 py-0.5 font-medium text-destructive'>{t('billing.stale')}</Text>
									</>
								</If>
							</Text>
						</View>
						<View class='shrink block rounded-lg border border-border p-4'>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('billing.local_tracked')}
							</Text>
							<Text class='mt-1 text-lg font-semibold' web={{element: 'p'}}>
								{t('billing.local_month', {amount: formatCurrency(overview.value.local.spent_amount, overview.value.local.currency)})}
							</Text>
						</View>
					</View>
				</If>
			</SettingsProvidersSection>
			<If when={props.kind === 'OPENROUTER'}>
				<SettingsProvidersSection title={t('billing.management_key')} description={t('billing.management_key_hint')}>
					<ShadInput
						id='billing-key'
						modelValue={credential.value}
						onUpdateModelValue={($value: any) => {
							credential.value = $value;
						}}
						type='password'
						autocomplete='off'
						accessibilityLabel={t('billing.management_key')}
						placeholder={hasCredential.value ? '••••••••' : ''}
						testID='provider-billing-key'
					/>
					<View class='flex flex-wrap gap-2'>
						<If when={!overview.value?.is_enabled}>
							<ShadButton variant='outline' size='sm' disabled={loading.value} testID='provider-billing-enable' onClick={enable}>
								<Text class='shrink min-w-auto'>{t('billing.enable')}</Text>
							</ShadButton>
						</If>
						<If when={hasCredential.value || overview.value?.is_enabled}>
							<ShadButton class='text-destructive' variant='outline' size='sm' onClick={remove}>
								<Text class='shrink min-w-auto'>{t('billing.remove')}</Text>
							</ShadButton>
						</If>
					</View>
				</SettingsProvidersSection>
			</If>
		</View>
	);
}
