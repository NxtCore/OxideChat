import {View, Text} from 'nsh';
import {attributes} from '../../../lib/page-parts';
import {each, css} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlDiv} from '../../../ui/html';
import SettingsPage from '../../../components/settings/SettingsPage';
import ConfigFileBadge from '../../../components/settings/ConfigFileBadge';
import SettingsListSkeleton from '../../../components/settings/ListSkeleton';
import ModelIcon from '../../../components/ModelIcon';
import {ShadButton, ShadInput, ShadTabs, ShadTabsList, ShadTabsTrigger, ShadSwitch} from '../../../ui';
import {NuxtLink} from '../../../lib/nuxt';
import {ChevronRight, Loader2, Network, Plus, RotateCw, Search} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useProviderBillingStore} from '../../../stores/providerBillingStore';
import type {ProviderResponse} from '../../../../legacy/types/generated/ProviderResponse';
import {KIND_CHAT_PROTOCOL} from '../../../../legacy/types/generated/protocols';
import {billingProgress, upstreamSummary} from '../../../utils/providerBilling';
import {hostedTemplateOf, providerHost} from '../../../../legacy/utils/providerTemplates';
import {useRouter} from '../../../lib/nuxt';
import {ref, computed, onMounted} from '../../../lib/vue';
import {adminProviders, saveProvider} from '../../../composables/api/providers';
import {formatCurrency} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.providers', titleFallback: 'Providers'};

export default function PagesSettingsProvidersIndex(props: ComponentProps) {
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

	return (
		<SettingsPage
			title={t('title')}
			description={t('description')}
			actionsSlot={() => (
				<ShadButton
					size='sm'
					testID='provider-add'
					onClick={() => {
						router.push('/settings/providers/new');
					}}
				>
					<Plus class='h-4 w-4' />
					<Text class='shrink min-w-auto'>{t('add_provider')}</Text>
				</ShadButton>
			)}
		>
			<View class='mb-3 flex flex-wrap items-center gap-3'>
				<View class='shrink block relative w-full sm:w-80'>
					<Search class='pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground' />
					<ShadInput
						class='pl-9'
						modelValue={search.value}
						onUpdateModelValue={($value: any) => {
							search.value = $value;
						}}
						type='search'
						placeholder={t('list.search')}
						accessibilityLabel={t('list.search')}
						testID='provider-search'
					/>
				</View>
				<ShadTabs
					modelValue={filter.value}
					onUpdateModelValue={($value: any) => {
						filter.value = $value;
					}}
				>
					<ShadTabsList>
						<Each of={each(FILTERS)} key={option => option}>
							{option => (
								<ShadTabsTrigger value={option()} testID={`provider-filter-${option()}`}>
									<Text class='shrink min-w-auto'>{t(`list.filter_${option()}`)}</Text>
									<Text class='shrink min-w-auto ml-1 text-muted-foreground'>{counts.value[option()]}</Text>
								</ShadTabsTrigger>
							)}
						</Each>
					</ShadTabsList>
				</ShadTabs>
				<If when={billingIds.value.length}>
					<ShadButton class='ml-auto' variant='outline' size='sm' disabled={refreshingBilling.value} onClick={refreshAllBilling}>
						<If when={refreshingBilling.value} else={<RotateCw class='h-4 w-4' />}>
							<Loader2 class='h-4 w-4 animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{t('billing.refresh')}</Text>
					</ShadButton>
				</If>
			</View>
			<If
				when={!loaded.value}
				else={
					<If
						when={!providers.value.length}
						else={
							<View class='block overflow-hidden rounded-lg border border-border bg-card'>
								<View class='hidden grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1.3fr)_4.5rem] gap-4 border-b border-border bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground md:grid'>
									<Text class='shrink'>{t('list.provider')}</Text>
									<Text class='shrink'>{t('list.type')}</Text>
									<Text class='shrink'>{t('list.spend')}</Text>
									<Text class='shrink text-right'>{t('list.enabled')}</Text>
								</View>
								<Each of={each(visible.value)} key={provider => provider.id}>
									{provider => (
										<HtmlDiv
											class='grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-border px-4 py-3 last:border-0 hover:bg-accent/40 md:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1.3fr)_4.5rem]'
											testID={`provider-row-${provider().kind}`}
											{...attributes({'data-provider': provider().name})}
											onClick={() => {
												open(provider());
											}}
										>
											<View class={cx('shrink flex min-w-0 items-center gap-3', provider().is_enabled ? '' : 'opacity-60')}>
												<View class='flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted/60'>
													<ModelIcon provider={iconOf(provider())} size='h-[18px] w-[18px]' />
												</View>
												<View class='shrink block min-w-0'>
													<NuxtLink
														class='block truncate text-sm font-medium text-foreground hover:underline'
														to={`/settings/providers/${provider().id}`}
														onClick={() => {}}
													>
														<Text class='shrink truncate'>{provider().name}</Text>
													</NuxtLink>
													<Text class='truncate font-mono text-xs text-muted-foreground' web={{element: 'p'}}>
														{providerHost(provider().base_url)}
													</Text>
													<If when={provider().managed_by_config_file}>
														<View class='mt-1 flex'>
															<ConfigFileBadge />
														</View>
													</If>
												</View>
											</View>
											<View class={cx('shrink hidden min-w-0 md:block', provider().is_enabled ? '' : 'opacity-60')}>
												<Text>
													<View class='w-fit inline-flex rounded-md border border-border px-1.5 py-0.5 text-xs font-medium'>
														<Text class='shrink min-w-auto'>{typeLabel(provider())}</Text>
													</View>
												</Text>
												<Text class='mt-1 truncate text-xs text-muted-foreground' web={{element: 'p'}}>
													{chatLabel(provider())}
												</Text>
											</View>
											<View class='shrink hidden min-w-0 text-sm md:block'>
												<If when={billing.value[provider().id]} else={<Text class='text-muted-foreground'>{'—'}</Text>}>
													<Text class='truncate' web={{element: 'p'}}>
														{upstreamSummary(billing.value[provider().id], store.getTranslation) ||
															t('billing.local_month', {
																amount: formatCurrency(
																	billing.value[provider().id].local.spent_amount,
																	billing.value[provider().id].local.currency
																),
															})}
													</Text>
													<If
														when={billing.value[provider().id].upstream?.limit_amount != null}
														else={
															<If when={billing.value[provider().id].upstream}>
																<Text class='truncate text-xs text-muted-foreground' web={{element: 'p'}}>
																	{t('billing.local_month', {
																		amount: formatCurrency(
																			billing.value[provider().id].local.spent_amount,
																			billing.value[provider().id].local.currency
																		),
																	})}
																</Text>
															</If>
														}
													>
														<View class='block mt-1.5 h-1 w-28 overflow-hidden rounded-full bg-muted'>
															<View
																class='block h-full rounded-full bg-primary'
																style={css({width: billingProgress(billing.value[provider().id]) + '%'})}
															/>
														</View>
													</If>
												</If>
											</View>
											<HtmlDiv class='shrink flex items-center justify-end gap-2' onClick={() => {}}>
												<ShadSwitch
													modelValue={provider().is_enabled}
													disabled={provider().managed_by_config_file}
													accessibilityLabel={t('list.enabled')}
													testID={`provider-enabled-${provider().id}`}
													onUpdateModelValue={(value: boolean) => toggle(provider(), value)}
												/>
												<ChevronRight class='hidden h-4 w-4 text-muted-foreground md:block' />
											</HtmlDiv>
										</HtmlDiv>
									)}
								</Each>
								<If when={!visible.value.length}>
									<Text class='px-4 py-8 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
										{t('list.no_match')}
									</Text>
								</If>
							</View>
						}
					>
						<View class='flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-6 py-12 text-center' testID='provider-empty'>
							<Network class='h-8 w-8 text-muted-foreground' />
							<Text class='shrink font-medium' web={{element: 'p'}}>
								{t('list.empty_title')}
							</Text>
							<Text class='shrink max-w-md text-sm text-muted-foreground' web={{element: 'p'}}>
								{t('list.empty_description')}
							</Text>
							<ShadButton
								size='sm'
								onClick={() => {
									router.push('/settings/providers/new');
								}}
							>
								<Plus class='h-4 w-4' />
								<Text class='shrink min-w-auto'>{t('add_provider')}</Text>
							</ShadButton>
						</View>
					</If>
				}
			>
				<SettingsListSkeleton />
			</If>
		</SettingsPage>
	);
}
