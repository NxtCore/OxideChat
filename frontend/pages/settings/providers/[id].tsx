import {View, Text} from 'nsh';
import {unref, each} from '../../../lib/vue';
import SettingsPage from '../../../components/settings/SettingsPage';
import ConfigFileBadge from '../../../components/settings/ConfigFileBadge';
import ModelIcon from '../../../components/ModelIcon';
import SettingsDetailSkeleton from '../../../components/settings/DetailSkeleton';
import SettingsProvidersConnection from '../../../components/settings/providers/Connection';
import SettingsProvidersEndpoints from '../../../components/settings/providers/Endpoints';
import SettingsProvidersModels from '../../../components/settings/providers/Models';
import SettingsProvidersCosts from '../../../components/settings/providers/Costs';
import SettingsProvidersBilling from '../../../components/settings/providers/Billing';
import SettingsProvidersCatalog from '../../../components/settings/providers/Catalog';
import {
	ShadButton,
	ShadLabel,
	ShadSwitch,
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadDialogFooter,
} from '../../../ui';
import {DisabledArea} from '../../../ui/html';
import {ArrowLeft, Loader2, PlugZap, RotateCw, Trash2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {providerHost} from '../../../../legacy/utils/providerTemplates';
import {useRoute, useRouter} from '../../../lib/nuxt';
import {useProviderSetup} from '../../../composables/useProviderSetup';
import {ref, computed, onMounted} from '../../../lib/vue';
import {useSettingsForm} from '../../../composables/useSettingsForm';
import {syncProvider, deleteProvider, adminProvider} from '../../../composables/api/providers';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {
	titleKey: 'settings.tabs.providers',
	titleFallback: 'Provider',
	key: route => route.fullPath,
};

export default function PagesSettingsProvidersId(props: ComponentProps) {
	const store = useMainStore();
	const route = useRoute();
	const router = useRouter();
	const t = (key: string, params?: Record<string, string | number>) => store.getTranslation(`settings.providers.${key}`, params);
	const setup = useProviderSetup();

	const loading = ref(true);
	const loadFailed = ref(false);
	const syncing = ref(false);
	const deleteOpen = ref(false);
	const deleting = ref(false);
	const tab = ref('connection');
	const managed = computed(() => !!setup.existing?.managed_by_config_file);
	const tabs = computed(() => ['connection', 'endpoints', 'models', 'costs', 'billing', ...(setup.existing?.kind === 'OPENROUTER' ? ['catalog'] : [])]);

	const settingsForm = useSettingsForm({
		value: () => setup.form,
		restore: saved => Object.assign(setup.form, saved),
		save: async () => {
			const saved = await setup.save();
			setup.load(saved);
		},
		validate: () => setup.problem(),
		canEdit: () => !managed.value,
		savedKey: 'settings.providers.save_success',
		errorKey: 'settings.providers.save_error',
	});

	async function sync() {
		if (!setup.existing) return;
		syncing.value = true;
		try {
			const result = (await syncProvider(setup.existing.id)) as {success: boolean; message: string};
			if (!result.success) throw new Error(result.message);
			store.toast(t('syncing_provider_success'), {type: 'success'});
		} catch (e: any) {
			store.toast(t('syncing_provider_failed'), {type: 'error', description: e?.message});
		} finally {
			syncing.value = false;
		}
	}

	async function remove() {
		if (!setup.existing) return;
		deleting.value = true;
		try {
			await deleteProvider(setup.existing.id);
			settingsForm.reset();
			settingsForm.markSaved();
			store.toast(t('delete_success'), {type: 'success'});
			await router.push('/settings/providers');
		} catch (e: any) {
			store.toast(t('delete_error'), {type: 'error', description: e?.message});
		} finally {
			deleting.value = false;
		}
	}

	onMounted(async () => {
		setup.loadRates();
		await loadProvider();
	});

	async function loadProvider() {
		loading.value = true;
		loadFailed.value = false;
		try {
			setup.load(await adminProvider(String(route.params.id)));
			settingsForm.markSaved();
		} catch (e: any) {
			if (e?.status !== 404) {
				loadFailed.value = true;
				console.error('Failed to load provider:', e);
			}
		} finally {
			loading.value = false;
		}
	}

	return (
		<SettingsPage
			title={unref(setup).existing?.name ?? t('title')}
			description={unref(setup).existing ? providerHost(unref(setup).existing.base_url) : ''}
			form={unref(settingsForm)}
			leadingSlot={() => (
				<>
					<ShadButton
						class='shrink-0'
						variant='ghost'
						size='icon'
						accessibilityLabel={t('setup.back')}
						testID='provider-editor-back'
						onClick={() => {
							router.push('/settings/providers');
						}}
					>
						<ArrowLeft class='h-4 w-4' />
					</ShadButton>
					<If when={unref(setup).existing}>
						<View class='flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted'>
							<ModelIcon provider={unref(setup).hosted?.icon ?? unref(setup).existing.vendor ?? unref(setup).existing.name} />
						</View>
					</If>
				</>
			)}
			actionsSlot={
				unref(setup).existing
					? () => (
							<>
								<View class='flex items-center gap-2 pr-1'>
									<ShadLabel class='text-sm font-normal' for='provider-enabled'>
										<Text class='shrink min-w-auto'>{t('list.enabled')}</Text>
									</ShadLabel>
									<ShadSwitch
										id='provider-enabled'
										disabled={managed.value}
										modelValue={unref(setup).form.isEnabled}
										onUpdateModelValue={($value: any) => {
											unref(setup).form.isEnabled = $value;
										}}
										testID='provider-enabled'
									/>
								</View>
								<ShadButton
									variant='outline'
									disabled={!unref(setup).canTest || unref(setup).testing}
									testID='provider-test'
									onClick={() => {
										unref(setup).test();
									}}
								>
									<If when={unref(setup).testing} else={<PlugZap class='h-4 w-4' />}>
										<Loader2 class='h-4 w-4 animate-spin' />
									</If>
									<Text class='shrink min-w-auto'>{t('test')}</Text>
								</ShadButton>
								<ShadButton variant='outline' disabled={syncing.value} testID='provider-sync' onClick={sync}>
									<If when={syncing.value} else={<RotateCw class='h-4 w-4' />}>
										<Loader2 class='h-4 w-4 animate-spin' />
									</If>
									<Text class='shrink min-w-auto'>{t('setup.sync')}</Text>
								</ShadButton>
								<If when={!managed.value}>
									<ShadButton
										class='text-destructive'
										variant='outline'
										testID='provider-delete'
										onClick={() => {
											deleteOpen.value = true;
										}}
									>
										<Trash2 class='h-4 w-4' />
										<Text class='shrink min-w-auto'>{store.getTranslation('common.delete')}</Text>
									</ShadButton>
								</If>
							</>
						)
					: undefined
			}
		>
			<If
				when={loading.value}
				else={
					<If
						when={loadFailed.value}
						else={
							<If
								when={!unref(setup).existing}
								else={
									<>
										<ShadTabs
											class='mb-5 w-full'
											modelValue={tab.value}
											onUpdateModelValue={($value: any) => {
												tab.value = $value;
											}}
										>
											<ShadTabsList>
												<Each of={each(tabs.value)} key={name => name}>
													{name => (
														<ShadTabsTrigger value={name()} testID={`provider-tab-${name()}`}>
															<Text class='shrink min-w-auto'>{t(`setup.tab_${name()}`)}</Text>
														</ShadTabsTrigger>
													)}
												</Each>
											</ShadTabsList>
										</ShadTabs>
										<If when={managed.value}>
											<View
												class='mb-5 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/40 p-4'
												role='status'
												testID='provider-config-file'
											>
												<ConfigFileBadge />
												<Text class='shrink text-sm text-muted-foreground'>{store.getTranslation('settings.config_file.provider_hint')}</Text>
											</View>
										</If>
										<DisabledArea disabled={managed.value}>
											<SettingsProvidersConnection setup={unref(setup)} classList={{hidden: !(tab.value === 'connection')}} />
											<SettingsProvidersEndpoints setup={unref(setup)} classList={{hidden: !(tab.value === 'endpoints')}} />
											<SettingsProvidersModels setup={unref(setup)} classList={{hidden: !(tab.value === 'models')}} />
											<SettingsProvidersCosts setup={unref(setup)} classList={{hidden: !(tab.value === 'costs')}} />
										</DisabledArea>
										<SettingsProvidersBilling
											providerId={unref(setup).existing.id}
											kind={unref(setup).existing.kind}
											classList={{hidden: !(tab.value === 'billing')}}
										/>
										<If when={tab.value === 'catalog'}>
											<SettingsProvidersCatalog providerId={unref(setup).existing.id} />
										</If>
									</>
								}
							>
								<Text class='py-12 text-center text-muted-foreground' web={{element: 'p'}}>
									{t('setup.not_found')}
								</Text>
							</If>
						}
					>
						<View class='flex flex-col items-center gap-3 py-12 text-muted-foreground' testID='provider-load-error'>
							<Text class='shrink' web={{element: 'p'}}>
								{t('setup.load_error')}
							</Text>
							<ShadButton variant='outline' size='sm' onClick={loadProvider}>
								<Text class='shrink min-w-auto'>{store.getTranslation('assignments.retry')}</Text>
							</ShadButton>
						</View>
					</If>
				}
			>
				<SettingsDetailSkeleton tabs />
			</If>
			<ShadDialog
				open={deleteOpen.value}
				onUpdateOpen={($value: any) => {
					deleteOpen.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-md'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{t('setup.delete_title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{t('setup.delete_description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								deleteOpen.value = false;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton variant='destructive' disabled={deleting.value} testID='provider-delete-confirm' onClick={remove}>
							<If when={deleting.value}>
								<Loader2 class='h-4 w-4 animate-spin' />
							</If>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.delete')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</SettingsPage>
	);
}
