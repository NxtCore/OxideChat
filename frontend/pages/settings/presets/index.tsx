import {View, Text} from 'nsh';
import {attributes} from '../../../lib/page-parts';
import {each} from '../../../lib/vue';
import {HtmlImg, HtmlButton} from '../../../ui/html';
import ConfigFileBadge from '../../../components/settings/ConfigFileBadge';
import SettingsPage from '../../../components/settings/SettingsPage';
import SettingsListSkeleton from '../../../components/settings/ListSkeleton';
import SettingsPresetsAdminList from '../../../components/settings/presets/AdminList';
import SettingsPresetsDeleteDialog from '../../../components/settings/presets/DeleteDialog';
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
import {Copy, CopyPlus, Eye, MessageSquare, MoreHorizontal, Pencil, Plus, Trash2, Wand2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {usePresetStore} from '../../../stores/presetStore';
import {ADMIN_PRESETS_VIEW} from '../../../../legacy/types/generated/permissions';
import type {PresetResponse, PresetScope} from '../../../../legacy/types/presets';
import {useRouter, useRoute} from '../../../lib/nuxt';
import {ref, computed, watch, onMounted} from '../../../lib/vue';
import {isArena, presetToRequest, presetScopeLabel} from '../../../../legacy/utils/presets';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

type PresetTab = 'mine' | 'team' | 'organization' | 'shared' | 'all';

export const meta: any = {titleKey: 'settings.tabs.presets', titleFallback: 'Presets'};

export default function PagesSettingsPresetsIndex(props: ComponentProps) {
	const TAB_SCOPES: Partial<Record<PresetTab, PresetScope>> = {mine: 'personal', team: 'team', organization: 'installation'};

	const store = useMainStore();
	const presetStore = usePresetStore();
	const router = useRouter();
	const route = useRoute();

	const t = (key: string) => store.getTranslation(`presets.settings.${key}`);

	const pendingDelete = ref<PresetResponse | null>(null);

	const scopes = computed(() => presetStore.scopes);
	const standardPresets = computed(() => presetStore.presets.filter(preset => !isArena(preset)));
	const hasAnyScope = computed(() => !!scopes.value && (scopes.value.personal || scopes.value.teams.length > 0 || scopes.value.installation));

	const visibleTabs = computed<PresetTab[]>(() => {
		const has = (scope: PresetScope) => standardPresets.value.some(preset => preset.scope === scope && !preset.shared);
		const tabs: PresetTab[] = ['mine'];
		if ((scopes.value?.teams.length ?? 0) > 0 || has('team')) tabs.push('team');
		if (scopes.value?.installation || has('installation')) tabs.push('organization');
		if (standardPresets.value.some(preset => preset.shared)) tabs.push('shared');
		if (store.hasPermission(ADMIN_PRESETS_VIEW)) tabs.push('all');
		return tabs;
	});

	const queryTab = route.query.tab as PresetTab | undefined;
	const currentTab = ref<PresetTab>(queryTab && (queryTab in TAB_SCOPES || queryTab === 'shared' || queryTab === 'all') ? queryTab : 'mine');

	watch(currentTab, tab => router.replace({query: tab === 'mine' ? {} : {tab}}));

	const rows = computed(() =>
		standardPresets.value.filter(preset => (currentTab.value === 'shared' ? preset.shared : !preset.shared && preset.scope === TAB_SCOPES[currentTab.value]))
	);

	const canCreate = computed(() => {
		if (!scopes.value) return false;
		if (currentTab.value === 'team') return scopes.value.teams.length > 0;
		if (currentTab.value === 'organization') return scopes.value.installation;
		if (currentTab.value === 'shared' || currentTab.value === 'all') return false;
		return scopes.value.personal;
	});

	const newPresetPath = computed(() => `/settings/presets/new?scope=${TAB_SCOPES[currentTab.value]}`);

	onMounted(() => Promise.all([presetStore.ensurePresets(), presetStore.ensureScopes()]));

	async function setEnabled(preset: PresetResponse, enabled: boolean) {
		try {
			await presetStore.updatePreset(preset.id, {...presetToRequest(preset), is_enabled: enabled});
			store.toast(t(enabled ? 'enabled_toast' : 'disabled_toast'), {type: 'success'});
		} catch (e: any) {
			store.toast(t('save_error'), {type: 'error', description: errorMessage(e, '')});
		}
	}

	function duplicate(preset: PresetResponse) {
		presetStore.draft = {...presetToRequest(preset), slug: '', name: store.getTranslation('presets.copy_name', {name: preset.name}), base_model: preset.base_model};
		router.push('/settings/presets/new');
	}

	return (
		<SettingsPage
			title={t('title')}
			description={t('description')}
			actionsSlot={
				canCreate.value
					? () => (
							<ShadButton
								testID='preset-create'
								onClick={() => {
									router.push(newPresetPath.value);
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
				when={!presetStore.loaded}
				else={
					<>
						<If when={visibleTabs.value.length > 1}>
							<ShadTabs
								class='mb-5 w-full'
								modelValue={currentTab.value}
								onUpdateModelValue={($value: any) => {
									currentTab.value = $value;
								}}
							>
								<ShadTabsList>
									<Each of={each(visibleTabs.value)} key={tab => tab}>
										{tab => (
											<ShadTabsTrigger value={tab()} testID={`presets-tab-${tab()}`}>
												<Text class='shrink min-w-auto'>{t(`tabs.${tab()}`)}</Text>
											</ShadTabsTrigger>
										)}
									</Each>
								</ShadTabsList>
							</ShadTabs>
						</If>
						<If
							when={currentTab.value === 'all' && store.hasPermission(ADMIN_PRESETS_VIEW)}
							else={
								<If
									when={currentTab.value === 'mine' && rows.value.length === 0}
									else={
										<If
											when={rows.value.length === 0}
											else={
												<View class='block space-y-2'>
													<If when={currentTab.value !== 'mine' && !canCreate.value}>
														<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
															{t('read_only')}
														</Text>
													</If>
													<Each of={each(rows.value)} key={preset => preset.id}>
														{preset => (
															<View
																class='flex items-center gap-4 rounded-lg border border-border bg-card px-4 py-3'
																testID='preset-row'
																{...attributes({'data-preset-key': preset().key})}
															>
																<View class='flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-primary/10'>
																	<If when={preset().icon} else={<Wand2 class='h-5 w-5 text-primary' />}>
																		<HtmlImg class='shrink h-full w-full object-cover' src={preset().icon} alt='' />
																	</If>
																</View>
																<NuxtLink class='min-w-0 flex-1' to={`/settings/presets/${preset().id}`}>
																	<View class='flex flex-wrap items-center gap-2'>
																		<Text class='shrink min-w-auto font-medium text-foreground'>{preset().name}</Text>
																		<If when={preset().scope === 'team' || preset().shared}>
																			<Text
																				class='shrink min-w-auto rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary'
																				testID='preset-row-scope'
																			>
																				{presetScopeLabel(preset(), store.getTranslation)}
																			</Text>
																		</If>
																		<If when={preset().managed_by_config_file}>
																			<ConfigFileBadge />
																		</If>
																		<If when={preset().unavailable}>
																			<Text class='shrink min-w-auto rounded-full bg-destructive/10 px-2 py-0.5 text-xs text-destructive'>
																				{store.getTranslation(`presets.unavailable.${preset().unavailable}`)}
																			</Text>
																		</If>
																	</View>
																	<Text class='truncate text-sm text-muted-foreground' web={{element: 'p'}}>
																		{preset().base_model
																			? store.getTranslation('presets.picker.on_model', {model: preset().base_model.display_name})
																			: store.getTranslation('presets.unavailable.base_model_unavailable')}
																	</Text>
																</NuxtLink>
																<HtmlButton
																	class='shrink min-w-auto hidden items-center gap-1 rounded-md px-2 py-1 font-mono text-xs text-muted-foreground hover:bg-accent sm:inline-flex'
																	accessibilityHint={t('copy_id')}
																	onClick={() => {
																		store.copyToClipboard(preset().key);
																	}}
																>
																	<Text class='shrink min-w-auto'>{preset().key}</Text>
																	<Copy class='h-3 w-3' />
																</HtmlButton>
																<If when={preset().can_edit}>
																	<ShadSwitch
																		testID='preset-row-enabled'
																		modelValue={preset().is_enabled}
																		disabled={preset().disabled_by_admin && !scopes.value?.installation}
																		accessibilityLabel={t('enabled')}
																		onUpdateModelValue={value => setEnabled(preset(), Boolean(value))}
																	/>
																</If>
																<ShadDropdownMenu>
																	<ShadDropdownMenuTrigger asChild>
																		<ShadButton
																			class='h-8 w-8'
																			variant='ghost'
																			size='icon'
																			testID='preset-row-menu'
																			accessibilityLabel={t('actions')}
																		>
																			<MoreHorizontal class='h-4 w-4' />
																		</ShadButton>
																	</ShadDropdownMenuTrigger>
																	<ShadDropdownMenuContent class='border-border bg-popover' align='end'>
																		<ShadDropdownMenuItem
																			class='text-popover-foreground focus:bg-accent'
																			onClick={() => {
																				router.push(`/settings/presets/${preset().id}`);
																			}}
																		>
																			<If when={preset().can_edit} else={<Eye class='mr-2 h-4 w-4' />}>
																				<Pencil class='mr-2 h-4 w-4' />
																			</If>
																			<Text class='shrink min-w-auto'>{t(preset().can_edit ? 'edit' : 'view')}</Text>
																		</ShadDropdownMenuItem>
																		<If when={hasAnyScope.value}>
																			<ShadDropdownMenuItem
																				class='text-popover-foreground focus:bg-accent'
																				testID='preset-row-duplicate'
																				onClick={() => {
																					duplicate(preset());
																				}}
																			>
																				<CopyPlus class='mr-2 h-4 w-4' />
																				<Text class='shrink min-w-auto'>{t('duplicate')}</Text>
																			</ShadDropdownMenuItem>
																		</If>
																		<If when={preset().can_manage}>
																			<ShadDropdownMenuSeparator class='bg-border' />
																			<ShadDropdownMenuItem
																				class='text-destructive focus:bg-destructive/10'
																				testID='preset-row-delete'
																				onClick={() => {
																					pendingDelete.value = preset();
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
											<Text
												class='rounded-xl border border-dashed border-border px-6 py-12 text-center text-sm text-muted-foreground'
												testID='presets-empty-shared'
											>
												{t(canCreate.value ? 'empty_shared_editable' : 'empty_shared')}
											</Text>
										</If>
									}
								>
									<View class='flex flex-col items-center rounded-xl border border-dashed border-border px-6 py-12 text-center' testID='presets-empty'>
										<Wand2 class='mb-4 h-10 w-10 text-primary' />
										<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
											{t('empty_title')}
										</Text>
										<Text class='shrink mt-1 max-w-md text-sm text-muted-foreground' web={{element: 'p'}}>
											{t('empty_description')}
										</Text>
										<View class='shrink mt-5 flex flex-wrap justify-center gap-2'>
											<If when={canCreate.value}>
												<ShadButton
													onClick={() => {
														router.push(newPresetPath.value);
													}}
												>
													<Plus class='h-4 w-4' />
													<Text class='shrink min-w-auto'>{t('create')}</Text>
												</ShadButton>
											</If>
											<ShadButton
												variant='outline'
												onClick={() => {
													router.push('/');
												}}
											>
												<MessageSquare class='h-4 w-4' />
												<Text class='shrink min-w-auto'>{t('start_from_chat')}</Text>
											</ShadButton>
										</View>
										<Text class='shrink mt-3 text-xs text-muted-foreground' web={{element: 'p'}}>
											{t('start_from_chat_hint')}
										</Text>
									</View>
								</If>
							}
						>
							<SettingsPresetsAdminList />
						</If>
					</>
				}
			>
				<SettingsListSkeleton />
			</If>
			<SettingsPresetsDeleteDialog
				preset={pendingDelete.value}
				onClose={() => {
					pendingDelete.value = null;
				}}
			/>
		</SettingsPage>
	);
}
