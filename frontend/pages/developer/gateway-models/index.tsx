import {View, Text} from 'nsh';
import {attributes} from '../../../lib/page-parts';
import {each} from '../../../lib/vue';
import {HtmlButton} from '../../../ui/html';
import SettingsPage from '../../../components/settings/SettingsPage';
import ConfigFileBadge from '../../../components/settings/ConfigFileBadge';
import SettingsListSkeleton from '../../../components/settings/ListSkeleton';
import DeveloperGatewayAliasesTab from '../../../components/developer/gateway/AliasesTab';
import DeveloperGatewayDeleteDialog from '../../../components/developer/gateway/DeleteDialog';
import {
	ShadButton,
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
	ShadSwitch,
	ShadDropdownMenu,
	ShadDropdownMenuTrigger,
	ShadDropdownMenuContent,
	ShadDropdownMenuItem,
	ShadDropdownMenuSeparator,
} from '../../../ui';
import {NuxtLink} from '../../../lib/nuxt';
import {Copy, CopyPlus, Eye, MoreHorizontal, Network, Pencil, Plus, Trash2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useGatewayModelsStore} from '../../../stores/gatewayModelsStore';
import {ADMIN_DEVELOPER_MODELS_EDIT} from '../../../../legacy/types/generated/permissions';
import type {AdminGatewayModelResponse} from '../../../../legacy/types/generated/AdminGatewayModelResponse';
import type {GatewayAliasesResponse} from '../../../../legacy/types/generated/GatewayAliasesResponse';
import {useRouter} from '../../../lib/nuxt';
import {ref, computed, watch, onMounted} from '../../../lib/vue';
import {errorMessage} from '../../../utils/format';
import {setGatewayModelEnabled, gatewayModelError, saveGatewayModel, gatewayModelRequest} from '../../../composables/api/gatewayModels';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {titleKey: 'developer.nav.gateway_models', titleFallback: 'Gateway Models'};

export default function PagesDeveloperGatewayModelsIndex(props: ComponentProps) {
	const store = useMainStore();
	const gatewayModels = useGatewayModelsStore();
	const router = useRouter();
	const t = (key: string, args?: Record<string, string | number>) => store.getTranslation(`gateway_models.${key}`, args);
	const MAX_NAME_LENGTH = 200;

	const pendingDelete = ref<AdminGatewayModelResponse | null>(null);
	const TABS = ['models', 'aliases'] as const;
	const tab = ref<(typeof TABS)[number]>('models');
	const canEdit = computed(() => store.hasPermission(ADMIN_DEVELOPER_MODELS_EDIT));

	const canChange = (model: AdminGatewayModelResponse) => canEdit.value && !model.managed_by_config_file;

	function summary(model: AdminGatewayModelResponse): string {
		const providers = new Set(model.targets.map(target => target.provider_name)).size;
		return t('summary', {targets: model.targets.length, providers});
	}

	async function load() {
		try {
			await gatewayModels.ensureModels();
		} catch (e: any) {
			gatewayModels.loaded = true;
			store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
		}
	}

	watch(tab, async value => {
		if (value !== 'aliases') return;
		try {
			await gatewayModels.ensureModelAliases();
		} catch (e: any) {
			gatewayModels.aliasesLoaded = true;
			store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
		}
	});

	function applyAliases(aliases: GatewayAliasesResponse) {
		gatewayModels.applyAliases(aliases);
	}

	function onDeleted() {
		if (pendingDelete.value) gatewayModels.removeModel(pendingDelete.value.id);
		pendingDelete.value = null;
	}

	async function setEnabled(model: AdminGatewayModelResponse, enabled: boolean) {
		try {
			const saved = await setGatewayModelEnabled(model.id, enabled);
			gatewayModels.upsertModel(saved);
			store.toast(t(enabled ? 'enabled_toast' : 'disabled_toast'), {type: 'success'});
		} catch (e: any) {
			store.toast(t('error.save'), {type: 'error', description: gatewayModelError(e)});
		}
	}

	async function duplicate(model: AdminGatewayModelResponse) {
		const taken = new Set(gatewayModels.models.flatMap(other => [other.name, ...other.aliases].map(name => name.toLowerCase())));
		const copy = (suffix: string) => [...model.name].slice(0, MAX_NAME_LENGTH - suffix.length).join('') + suffix;
		let name = copy('-copy');
		for (let n = 2; taken.has(name.toLowerCase()); n++) name = copy(`-copy-${n}`);
		try {
			const saved = await saveGatewayModel(null, {...gatewayModelRequest(model), name, aliases: [], enabled: false});
			gatewayModels.upsertModel(saved);
			router.push(`/developer/gateway-models/${saved.id}`);
		} catch (e: any) {
			store.toast(t('error.save'), {type: 'error', description: gatewayModelError(e)});
		}
	}

	onMounted(load);

	return (
		<SettingsPage
			class='!p-0'
			title={t('title')}
			description={t('description')}
			actionsSlot={
				canEdit.value
					? () => (
							<ShadButton
								testID='gateway-model-create'
								onClick={() => {
									router.push('/developer/gateway-models/new');
								}}
							>
								<Plus class='h-4 w-4' />
								<Text class='shrink min-w-auto'>{t('create')}</Text>
							</ShadButton>
						)
					: undefined
			}
		>
			<If
				when={!gatewayModels.loaded}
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
								<Each of={each(TABS)} key={id => id}>
									{id => (
										<ShadTabsTrigger value={id()} testID={`gateway-models-tab-${id()}`}>
											<Text class='shrink min-w-auto'>{t(`tab_${id()}`)}</Text>
										</ShadTabsTrigger>
									)}
								</Each>
							</ShadTabsList>
						</ShadTabs>
						<If
							when={tab.value === 'aliases'}
							else={
								<If
									when={gatewayModels.models.length === 0}
									else={
										<View class='block space-y-2'>
											<Each of={each(gatewayModels.models)} key={model => model.id}>
												{model => (
													<View
														class='flex items-center gap-4 rounded-lg border border-border bg-card px-4 py-3'
														testID='gateway-model-row'
														{...attributes({'data-name': model().name})}
													>
														<View class='flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10'>
															<Network class='h-5 w-5 text-primary' />
														</View>
														<NuxtLink class='min-w-0 flex-1' to={`/developer/gateway-models/${model().id}`}>
															<View class='flex flex-wrap items-center gap-1.5'>
																<Text class='shrink min-w-auto font-mono text-sm font-medium text-foreground'>{model().name}</Text>
																<If when={model().managed_by_config_file}>
																	<ConfigFileBadge />
																</If>
																<Each of={each(model().aliases)} key={alias => alias}>
																	{alias => (
																		<Text
																			class='shrink min-w-auto rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground'
																			testID='gateway-model-alias'
																		>
																			{alias()}
																		</Text>
																	)}
																</Each>
															</View>
															<Text class='truncate text-sm text-muted-foreground' testID='gateway-model-summary' web={{element: 'p'}}>
																{summary(model())}
															</Text>
														</NuxtLink>
														<HtmlButton
															class='shrink hidden size-6 min-h-6 min-w-6 items-center justify-center rounded-md text-xs text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex'
															type='button'
															accessibilityLabel={t('copy_name')}
															accessibilityHint={t('copy_name')}
															onClick={() => {
																store.copyToClipboard(model().name);
															}}
														>
															<Copy class='h-3.5 w-3.5' accessibilityElementsHidden />
														</HtmlButton>
														<If when={canEdit.value}>
															<ShadSwitch
																testID='gateway-model-enabled'
																modelValue={model().enabled}
																disabled={model().managed_by_config_file}
																accessibilityLabel={t('enabled')}
																onUpdateModelValue={value => setEnabled(model(), Boolean(value))}
															/>
														</If>
														<ShadDropdownMenu>
															<ShadDropdownMenuTrigger asChild>
																<ShadButton
																	class='h-8 w-8'
																	variant='ghost'
																	size='icon'
																	testID='gateway-model-menu'
																	accessibilityLabel={t('actions')}
																>
																	<MoreHorizontal class='h-4 w-4' />
																</ShadButton>
															</ShadDropdownMenuTrigger>
															<ShadDropdownMenuContent class='border-border bg-popover' align='end'>
																<ShadDropdownMenuItem
																	class='text-popover-foreground focus:bg-accent'
																	onClick={() => {
																		router.push(`/developer/gateway-models/${model().id}`);
																	}}
																>
																	<If when={canChange(model())} else={<Eye class='mr-2 h-4 w-4' />}>
																		<Pencil class='mr-2 h-4 w-4' />
																	</If>
																	<Text class='shrink min-w-auto'>{t(canChange(model()) ? 'edit' : 'view')}</Text>
																</ShadDropdownMenuItem>
																<If when={canEdit.value}>
																	<ShadDropdownMenuItem
																		class='text-popover-foreground focus:bg-accent'
																		testID='gateway-model-duplicate'
																		onClick={() => {
																			duplicate(model());
																		}}
																	>
																		<CopyPlus class='mr-2 h-4 w-4' />
																		<Text class='shrink min-w-auto'>{t('duplicate')}</Text>
																	</ShadDropdownMenuItem>
																</If>
																<If when={canChange(model())}>
																	<ShadDropdownMenuSeparator class='bg-border' />
																	<ShadDropdownMenuItem
																		class='text-destructive focus:bg-destructive/10'
																		testID='gateway-model-delete'
																		onClick={() => {
																			pendingDelete.value = model();
																		}}
																	>
																		<Trash2 class='mr-2 h-4 w-4' />
																		<Text class='shrink min-w-auto'>{t('delete')}</Text>
																	</ShadDropdownMenuItem>
																</If>
															</ShadDropdownMenuContent>
														</ShadDropdownMenu>
													</View>
												)}
											</Each>
										</View>
									}
								>
									<View
										class='flex flex-col items-center rounded-xl border border-dashed border-border px-6 py-12 text-center'
										testID='gateway-models-empty'
									>
										<Network class='mb-4 h-8 w-8 text-muted-foreground opacity-60' />
										<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
											{t('empty_title')}
										</Text>
										<Text class='shrink mt-1 max-w-md text-sm text-muted-foreground' web={{element: 'p'}}>
											{t('empty_description')}
										</Text>
										<If when={canEdit.value}>
											<ShadButton
												class='mt-5'
												onClick={() => {
													router.push('/developer/gateway-models/new');
												}}
											>
												<Plus class='h-4 w-4' />
												<Text class='shrink min-w-auto'>{t('create')}</Text>
											</ShadButton>
										</If>
									</View>
								</If>
							}
						>
							<If
								when={!gatewayModels.aliasesLoaded}
								else={
									<DeveloperGatewayAliasesTab
										models={gatewayModels.models}
										modelAliases={gatewayModels.modelAliases}
										canEdit={canEdit.value}
										onUpdate={applyAliases}
									/>
								}
							>
								<SettingsListSkeleton rows={4} />
							</If>
						</If>
					</>
				}
			>
				<SettingsListSkeleton rows={4} />
			</If>
			<DeveloperGatewayDeleteDialog
				model={pendingDelete.value}
				onClose={() => {
					pendingDelete.value = null;
				}}
				onDeleted={onDeleted}
			/>
		</SettingsPage>
	);
}
