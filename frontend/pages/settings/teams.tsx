import {View, Text, Scroll} from 'nsh';
import {unref, each} from '../../lib/vue';
import {dom, IntersectionObserver} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlButton, HtmlLabel, HtmlImg, Markup} from '../../ui/html';
import SettingsPage from '../../components/settings/SettingsPage';
import ConfigFileNotice from '../../components/settings/ConfigFileNotice';
import {
	ShadButton,
	ShadInput,
	ShadSkeleton,
	ShadLabel,
	ShadTextarea,
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
	ShadTabsContent,
	ShadCheckbox,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadSwitch,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogFooter,
} from '../../ui';
import {ADMIN_CONFIG_EDIT, ADMIN_TEAMS_EDIT} from '../../../legacy/types/generated/permissions';
import {computed, onMounted, onUnmounted, reactive, ref, watch} from '../../lib/vue';
import {Bot, Link2, Loader2, Network, Plus, Search, Trash2, Users} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useIconsStore} from '../../stores/icons';
import {sanitizeSvg} from '../../utils/sanitizeSvg';
import DefaultModelPicker from '../../components/settings/DefaultModelPicker';
import ProviderAllowlistEditor from '../../components/settings/ProviderAllowlistEditor';
import type {TeamProviderRouting} from '../../../legacy/types/generated/TeamProviderRouting';
import type {ProviderResponse as ProviderListItem, ModelListAdmin, TeamDetailed, TeamList, TeamRole, UserListResponse} from '../../../legacy/types/chat';
import {useRoute} from '../../lib/nuxt';
import {useSettingsForm} from '../../composables/useSettingsForm';
import {copyAllowlists, emptyAllowlistError} from '../../../legacy/utils/providerRouting';
import {useModelPicker} from '../../composables/useModelPicker';
import {adminModelsPath} from '../../composables/api/models';
import {adminTeams, adminTeam, createAdminTeam, putAdminTeam, deleteAdminTeam} from '../../composables/api/teams';
import {adminUsers} from '../../composables/api/users';
import {adminProviders} from '../../composables/api/providers';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.teams', titleFallback: 'Teams'};

export default function PagesSettingsTeams(props: ComponentProps) {
	const store = useMainStore();
	const route = useRoute();
	const iconStore = useIconsStore();

	const teams = ref<TeamList[]>([]);
	const selectedTeam = ref<TeamDetailed | null>(null);
	const users = ref<UserListResponse[]>([]);
	const providers = ref<ProviderListItem[]>([]);
	const search = ref('');
	const memberSearch = ref('');
	const activeTab = ref('members');
	const loadingTeams = ref(false);
	const saving = ref(false);
	const createOpen = ref(false);
	const deleteOpen = ref(false);

	const form = reactive({
		name: '',
		description: '',
		allow_all_models: false,
		default_model_id: null as string | null,
		member_ids: [] as string[],
		member_roles: {} as Record<string, TeamRole>,
		provider_ids: [] as string[],
		model_ids: [] as string[],
		provider_routing: {selector_enabled: null, allowed_providers: {}} as TeamProviderRouting,
	});
	const createForm = reactive({name: '', description: '', allow_all_models: false});

	const canEdit = computed(() => store.hasPermission(ADMIN_TEAMS_EDIT));
	const manager = computed(() => selectedTeam.value?.managed_by ?? null);
	const inConfigFile = computed(() => selectedTeam.value?.managed_by_config_file ?? false);
	const locked = computed(() => !canEdit.value || inConfigFile.value);

	const settingsForm = useSettingsForm({
		value: () => form,
		restore: saved => Object.assign(form, saved),
		canEdit: () => canEdit.value && selectedTeam.value !== null,
		normalize: value => ({
			name: value.name,
			description: value.description,
			allow_all_models: value.allow_all_models,
			default_model_id: value.default_model_id,
			members: [...value.member_ids].sort().map(id => `${id}:${value.member_roles[id] ?? 'member'}`),
			provider_ids: [...value.provider_ids].sort(),
			model_ids: [...value.model_ids].sort(),
			provider_routing: {
				selector_enabled: value.provider_routing.selector_enabled,
				allowed_providers: copyAllowlists(value.provider_routing.allowed_providers),
			},
		}),
		validate: () => emptyAllowlistError(form.provider_routing.allowed_providers),
		savedKey: 'settings.teams.save_success',
		errorKey: 'settings.teams.save_error',
		save: saveTeam,
	});

	const selectorMode = computed({
		get: () => (form.provider_routing.selector_enabled === null ? 'inherit' : form.provider_routing.selector_enabled ? 'on' : 'off'),
		set: (mode: string) => {
			form.provider_routing.selector_enabled = mode === 'inherit' ? null : mode === 'on';
		},
	});

	const filteredUsers = computed(() => {
		const query = memberSearch.value.trim().toLowerCase();
		if (!query) return users.value;
		return users.value.filter(user => user.username.toLowerCase().includes(query) || user.email.toLowerCase().includes(query));
	});

	function isProviderGranted(providerId: string) {
		return form.provider_ids.includes(providerId);
	}

	// --- Lazy-loaded models (admin) ---
	const {
		models,
		loading: modelsLoading,
		loadingMore: modelsLoadingMore,
		searchQuery: modelSearch,
		canLoadMore: canLoadMoreModels,
		loadInitial: loadModelsInitial,
		loadMore: loadMoreModels,
		onSearchInput: onModelSearch,
	} = useModelPicker<ModelListAdmin>({endpoint: adminModelsPath});
	const modelScroll = ref<HTMLElement | null>(null);
	const modelSentinel = ref<HTMLElement | null>(null);
	let modelObserver: IntersectionObserver | null = null;

	function setupModelObserver() {
		teardownModelObserver();
		if (!modelSentinel.value || !modelScroll.value) return;
		modelObserver = new IntersectionObserver(
			entries => {
				for (const entry of entries) {
					if (entry.isIntersecting && canLoadMoreModels.value) loadMoreModels();
				}
			},
			{root: modelScroll.value, rootMargin: '80px'}
		);
		modelObserver.observe(modelSentinel.value);
	}

	function teardownModelObserver() {
		if (modelObserver) {
			modelObserver.disconnect();
			modelObserver = null;
		}
	}

	// Load models the first time the Models tab is opened for a restricted team.
	watch([activeTab, () => form.allow_all_models], ([tab, allowAll]) => {
		if (tab === 'models' && !allowAll && models.value.length === 0 && !modelsLoading.value) {
			loadModelsInitial();
		}
	});

	// Attach the infinite-scroll observer whenever the sentinel actually mounts.
	// The tab content is mounted asynchronously by reka-ui, so a nextTick after the
	// tab switch is not reliable — watching the ref is.
	watch(modelSentinel, el => {
		if (el) setupModelObserver();
		else teardownModelObserver();
	});

	// --- Team detail ---
	function applySelected(team: TeamDetailed) {
		form.name = team.name;
		form.description = team.description ?? '';
		form.allow_all_models = team.allow_all_models;
		form.default_model_id = team.default_model_id ?? null;
		form.member_ids = team.members.map(member => member.id);
		form.member_roles = Object.fromEntries(team.members.map(member => [member.id, member.role]));
		form.provider_ids = [...team.model_access.provider_ids];
		form.model_ids = [...team.model_access.model_ids];
		form.provider_routing = {
			selector_enabled: team.provider_routing.selector_enabled,
			allowed_providers: copyAllowlists(team.provider_routing.allowed_providers),
		};
	}

	let searchTimer: ReturnType<typeof setTimeout> | null = null;
	watch(search, () => {
		if (searchTimer) clearTimeout(searchTimer);
		searchTimer = setTimeout(loadTeams, 300);
	});

	async function loadTeams() {
		loadingTeams.value = true;
		try {
			const result = await adminTeams({size: 100, search: search.value});
			teams.value = result.items ?? [];
			if (!selectedTeam.value && teams.value.length > 0) {
				const wanted = teams.value.find(team => team.id === route.query.team);
				await loadTeam((wanted ?? teams.value[0]).id);
			}
		} catch (e: any) {
			store.toast(store.getTranslation('settings.teams.load_error'), {type: 'error', description: e?.message});
		} finally {
			loadingTeams.value = false;
		}
	}

	async function loadUsers() {
		const result = await adminUsers({size: 100});
		users.value = result.items ?? [];
	}

	async function loadProviders() {
		const result = (await adminProviders()) as ProviderListItem[];
		providers.value = (result ?? []).filter(p => p.is_enabled).sort((a, b) => a.name.localeCompare(b.name));
	}

	async function loadTeam(id: string) {
		try {
			const team = await adminTeam(id);
			selectedTeam.value = team;
			applySelected(team);
			settingsForm.markSaved();
		} catch (e: any) {
			store.toast(store.getTranslation('settings.teams.load_error'), {type: 'error', description: e?.message});
		}
	}

	async function selectTeam(id: string) {
		if (id === selectedTeam.value?.id || !(await settingsForm.confirmDiscard())) return;
		await loadTeam(id);
	}

	function toggleId(list: string[], id: string, checked: boolean) {
		if (checked && !list.includes(id)) list.push(id);
		if (!checked) {
			const index = list.indexOf(id);
			if (index >= 0) list.splice(index, 1);
		}
	}

	function toggleMember(userId: string, checked: boolean) {
		toggleId(form.member_ids, userId, checked);
	}

	async function openCreate() {
		if (!(await settingsForm.confirmDiscard())) return;
		createForm.name = '';
		createForm.description = '';
		createForm.allow_all_models = false;
		createOpen.value = true;
	}

	async function createTeam() {
		saving.value = true;
		try {
			const team = await createAdminTeam({
				name: createForm.name.trim(),
				description: createForm.description || null,
				allow_all_models: createForm.allow_all_models,
			});
			store.toast(store.getTranslation('settings.teams.create_success'), {type: 'success'});
			createOpen.value = false;
			await loadTeams();
			await loadTeam(team.id);
		} catch (e: any) {
			store.toast(store.getTranslation('settings.teams.create_error'), {type: 'error', description: e?.message});
		} finally {
			saving.value = false;
		}
	}

	async function saveTeam() {
		if (!selectedTeam.value) return;
		const updated = await putAdminTeam(selectedTeam.value.id, '', {
			name: form.name,
			description: form.description || null,
			allow_all_models: form.allow_all_models,
			default_model_id: form.default_model_id,
			members: form.member_ids.map(id => ({user_id: id, role: form.member_roles[id] ?? 'member'})),
			provider_ids: form.provider_ids,
			model_ids: form.model_ids,
			provider_routing: form.provider_routing,
		});
		const wasMember = isOwnTeam(selectedTeam.value);
		const isMember = isOwnTeam(updated);
		const selectorChanged = selectedTeam.value.provider_routing.selector_enabled !== updated.provider_routing.selector_enabled;
		if (wasMember !== isMember || (isMember && selectorChanged)) store.refreshUserAccess();
		selectedTeam.value = updated;
		applySelected(updated);
		await loadTeams();
	}

	function isOwnTeam(team: TeamDetailed) {
		return team.members.some(member => member.id === store.auth.user?.id);
	}

	async function deleteSelected() {
		if (!selectedTeam.value || selectedTeam.value.is_default) return;
		saving.value = true;
		try {
			await deleteAdminTeam(selectedTeam.value.id);
			if (isOwnTeam(selectedTeam.value)) store.refreshUserAccess();
			store.toast(store.getTranslation('settings.teams.delete_success'), {type: 'success'});
			deleteOpen.value = false;
			selectedTeam.value = null;
			settingsForm.markSaved();
			await loadTeams();
		} catch (e: any) {
			store.toast(store.getTranslation('settings.teams.delete_error'), {type: 'error', description: e?.message});
		} finally {
			saving.value = false;
		}
	}

	onMounted(async () => {
		await Promise.all([loadUsers(), loadProviders(), loadTeams()]);
	});

	onUnmounted(teardownModelObserver);

	return (
		<SettingsPage
			title={store.getTranslation('settings.tabs.teams')}
			description={store.getTranslation('settings.teams.description')}
			form={unref(settingsForm)}
			actionsSlot={() => (
				<>
					<If when={!locked.value && selectedTeam.value && !selectedTeam.value.is_default}>
						<ShadButton
							class='gap-2 text-destructive hover:text-destructive'
							variant='outline'
							size='sm'
							disabled={saving.value}
							accessibilityLabel={store.getTranslation('common.delete')}
							onClick={() => {
								deleteOpen.value = true;
							}}
						>
							<Trash2 class='h-4 w-4' accessibilityElementsHidden />
						</ShadButton>
					</If>
					<If when={canEdit.value}>
						<ShadButton class='gap-2' variant='default' size='sm' onClick={openCreate}>
							<Plus class='h-4 w-4' />
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.create')}</Text>
						</ShadButton>
					</If>
				</>
			)}
		>
			<View class='grid gap-4 lg:grid-cols-[19rem_1fr]'>
				<View class='shrink block space-y-3'>
					<View class='block relative'>
						<Search class='absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground' />
						<ShadInput
							class='pl-8'
							modelValue={search.value}
							onUpdateModelValue={($value: any) => {
								search.value = $value;
							}}
							accessibilityLabel={store.getTranslation('settings.teams.search')}
							placeholder={store.getTranslation('settings.teams.search')}
						/>
					</View>
					<If
						when={loadingTeams.value}
						else={
							<View class='block space-y-2'>
								<Each of={each(teams.value)} key={team => team.id}>
									{team => (
										<HtmlButton
											class={cx(
												'border-border w-full rounded-lg border px-3 py-2.5 text-left transition-colors',
												selectedTeam.value?.id === team().id
													? 'border-primary/60 bg-accent/40'
													: 'border-border bg-card hover:border-primary/40 hover:bg-accent/10'
											)}
											type='button'
											onClick={() => {
												selectTeam(team().id);
											}}
										>
											<View class='flex items-center justify-between gap-2'>
												<Text class='shrink truncate font-medium text-foreground'>{team().name}</Text>
												<If
													when={team().is_default}
													else={
														<If when={team().managed_by}>
															<Text
																class='min-w-auto shrink-0 rounded-full border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground'
																accessibilityHint={store.getTranslation('settings.teams.managed_title', {
																	provider: team().managed_by.name,
																})}
																testID='team-managed-badge'
															>
																{store.getTranslation('settings.teams.managed_badge')}
															</Text>
														</If>
													}
												>
													<Text class='min-w-auto shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary'>
														{store.getTranslation('settings.teams.default')}
													</Text>
												</If>
											</View>
											<View class='mt-1 flex items-center gap-3 text-xs text-muted-foreground'>
												<View class='shrink min-w-auto inline-flex items-center gap-1'>
													<Users class='h-3 w-3' />
													<Text class='shrink min-w-auto'>
														{store.getTranslation('settings.teams.members_count', {count: team().member_count})}
													</Text>
												</View>
												<If when={team().allow_all_models}>
													<View class='shrink min-w-auto inline-flex items-center gap-1'>
														<Bot class='h-3 w-3' />
														<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.allow_all_models')}</Text>
													</View>
												</If>
											</View>
										</HtmlButton>
									)}
								</Each>
							</View>
						}
					>
						<View class='block space-y-2'>
							<Each of={each(4)} key={n => n}>
								{n => <ShadSkeleton class='h-[62px] w-full rounded-lg' />}
							</Each>
						</View>
					</If>
				</View>
				<If
					when={selectedTeam.value}
					else={
						<View class='shrink flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card py-20 text-center text-muted-foreground'>
							<Network class='h-8 w-8 opacity-50' />
							<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
								{store.getTranslation('settings.teams.no_selection_title')}
							</Text>
							<Text class='shrink max-w-xs text-sm' web={{element: 'p'}}>
								{store.getTranslation('settings.teams.no_selection')}
							</Text>
						</View>
					}
				>
					<View class='shrink block space-y-4'>
						<If when={inConfigFile.value}>
							<ConfigFileNotice hint='team' testID='team-config-file' />
						</If>
						<If when={manager.value}>
							<View class='flex items-start gap-3 rounded-lg border border-border bg-muted/30 p-4' testID='team-managed-note'>
								<Link2 class='mt-0.5 h-4 w-4 shrink-0 text-muted-foreground' />
								<View class='shrink min-w-auto block space-y-0.5'>
									<Text class='text-sm font-medium text-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.teams.managed_title', {provider: manager.value.name})}
									</Text>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.teams.managed_hint', {provider: manager.value.name})}
									</Text>
								</View>
							</View>
						</If>
						<View class='block rounded-lg border border-border bg-card p-4'>
							<View class='grid gap-4 md:grid-cols-2'>
								<View class='shrink block space-y-1.5'>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.name')}</Text>
									</ShadLabel>
									<ShadInput
										modelValue={form.name}
										onUpdateModelValue={($value: any) => {
											form.name = $value;
										}}
										disabled={locked.value || selectedTeam.value.is_default || manager.value !== null}
										testID='team-name'
									/>
								</View>
								<View class='shrink block space-y-1.5'>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.description_field')}</Text>
									</ShadLabel>
									<ShadTextarea
										modelValue={form.description}
										onUpdateModelValue={($value: any) => {
											form.description = $value;
										}}
										disabled={locked.value}
										rows='1'
									/>
								</View>
							</View>
						</View>
						<ShadTabs
							class='w-full'
							modelValue={activeTab.value}
							onUpdateModelValue={($value: any) => {
								activeTab.value = $value;
							}}
						>
							<ShadTabsList>
								<ShadTabsTrigger value='members'>
									<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.members')}</Text>
								</ShadTabsTrigger>
								<ShadTabsTrigger value='models'>
									<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.models')}</Text>
								</ShadTabsTrigger>
								<ShadTabsTrigger value='routing' testID='team-tab-routing'>
									<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.provider_routing')}</Text>
								</ShadTabsTrigger>
							</ShadTabsList>
							<ShadTabsContent class='mt-4 rounded-lg border border-border bg-card' value='members'>
								<View class='flex items-center gap-2 border-b border-border p-3'>
									<View class='min-w-0 block relative flex-1'>
										<Search class='absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground' />
										<ShadInput
											class='pl-8 h-9'
											modelValue={memberSearch.value}
											onUpdateModelValue={($value: any) => {
												memberSearch.value = $value;
											}}
											accessibilityLabel={store.getTranslation('settings.teams.search_members')}
											placeholder={store.getTranslation('settings.teams.search_members')}
										/>
									</View>
									<Text class='min-w-auto shrink-0 text-xs text-muted-foreground'>
										{store.getTranslation('settings.teams.selected_count', {count: form.member_ids.length})}
									</Text>
								</View>
								<Scroll keyboardShouldPersistTaps='handled' class='max-h-80' contentClass='block p-2'>
									<If when={filteredUsers.value.length === 0}>
										<Text class='py-8 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('settings.teams.no_members')}
										</Text>
									</If>
									<Each of={each(filteredUsers.value)} key={user => user.id}>
										{user => (
											<HtmlLabel class='flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-accent/40'>
												<ShadCheckbox
													modelValue={form.member_ids.includes(user().id)}
													disabled={!canEdit.value || selectedTeam.value.is_default || manager.value !== null}
													testID={`team-member-${user().username}`}
													onUpdateModelValue={checked => toggleMember(user().id, Boolean(checked))}
												/>
												<View class='block min-w-0 flex-1'>
													<Text class='block truncate text-sm text-foreground'>{user().username}</Text>
													<Text class='block truncate text-xs text-muted-foreground'>{user().email}</Text>
												</View>
												<If when={form.member_ids.includes(user().id)}>
													<ShadSelect
														modelValue={form.member_roles[user().id] ?? 'member'}
														disabled={!canEdit.value || unref(settingsForm).saving}
														onUpdateModelValue={role => (form.member_roles[user().id] = role as TeamRole)}
													>
														<ShadSelectTrigger class='h-8 w-32' testID={`member-role-${user().username}`} onClick={() => {}}>
															<ShadSelectValue />
														</ShadSelectTrigger>
														<ShadSelectContent>
															<ShadSelectItem value='member'>
																<Text>{store.getTranslation('settings.teams.role_member')}</Text>
															</ShadSelectItem>
															<ShadSelectItem value='admin'>
																<Text>{store.getTranslation('settings.teams.role_admin')}</Text>
															</ShadSelectItem>
														</ShadSelectContent>
													</ShadSelect>
												</If>
											</HtmlLabel>
										)}
									</Each>
								</Scroll>
							</ShadTabsContent>
							<ShadTabsContent class='mt-4 rounded-lg border border-border bg-card' value='models'>
								<View class='block border-b border-border p-3 space-y-1.5'>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.default_model')}</Text>
									</ShadLabel>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.teams.default_model_hint')}
									</Text>
									<DefaultModelPicker
										modelValue={form.default_model_id}
										onUpdateModelValue={($value: any) => {
											form.default_model_id = $value;
										}}
										disabled={locked.value}
										endpoint={adminModelsPath}
										selectedModelEndpoint={adminModelsPath}
										valueMode='uuid'
										placeholder={store.getTranslation('settings.teams.use_global_default')}
									/>
								</View>
								<View class='flex items-center justify-between gap-3 border-b border-border p-3'>
									<View class='shrink min-w-auto flex items-start gap-3'>
										<ShadSwitch
											class='mt-0.5'
											modelValue={form.allow_all_models}
											onUpdateModelValue={($value: any) => {
												form.allow_all_models = $value;
											}}
											disabled={locked.value}
										/>
										<View class='shrink min-w-auto block space-y-0.5'>
											<ShadLabel class='cursor-pointer'>
												<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.allow_all_models')}</Text>
											</ShadLabel>
											<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
												{store.getTranslation('settings.teams.allow_all_models_hint')}
											</Text>
										</View>
									</View>
								</View>
								<If when={!form.allow_all_models}>
									<View class='block border-b border-border p-3'>
										<View class='block relative'>
											<Search class='absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground' />
											<ShadInput
												class='pl-8 h-9'
												modelValue={unref(modelSearch)}
												accessibilityLabel={store.getTranslation('settings.teams.search_models')}
												placeholder={store.getTranslation('settings.teams.search_models')}
												onUpdateModelValue={($event: any) => {
													onModelSearch(String($event));
												}}
											/>
										</View>
									</View>
									<View class='grid gap-0 md:grid-cols-[16rem_1fr]'>
										<View class='shrink block border-b border-border p-3 md:border-b-0 md:border-r'>
											<Text
												class={cx('mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground')}
												role='header'
												accessibilityLevel={3}
											>
												{store.getTranslation('settings.teams.providers')}
											</Text>
											<Scroll keyboardShouldPersistTaps='handled' class='max-h-72' contentClass='block space-y-1'>
												<Each of={each(providers.value)} key={provider => provider.id}>
													{provider => (
														<HtmlLabel class='flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent/40'>
															<ShadCheckbox
																modelValue={form.provider_ids.includes(provider().id)}
																disabled={locked.value}
																onUpdateModelValue={checked => toggleId(form.provider_ids, provider().id, Boolean(checked))}
															/>
															<Text class='shrink truncate text-sm text-foreground'>{provider().name}</Text>
														</HtmlLabel>
													)}
												</Each>
											</Scroll>
										</View>
										<Scroll
											keyboardShouldPersistTaps='handled'
											class='shrink max-h-72'
											contentClass='block p-3'
											ref={(el: any) => {
												modelScroll.value = dom(el);
											}}
										>
											<If
												when={unref(modelsLoading)}
												else={
													<>
														<If when={unref(models).length === 0}>
															<Text class='py-8 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
																{store.getTranslation('settings.teams.no_models')}
															</Text>
														</If>
														<Each of={each(unref(models))} key={model => model.id}>
															{model => (
																<HtmlLabel
																	class={cx(
																		'flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5',
																		isProviderGranted(model().provider.id) ? 'opacity-50' : 'hover:bg-accent/40'
																	)}
																>
																	<ShadCheckbox
																		modelValue={form.model_ids.includes(model().id) || isProviderGranted(model().provider.id)}
																		disabled={locked.value || isProviderGranted(model().provider.id)}
																		onUpdateModelValue={checked => toggleId(form.model_ids, model().id, Boolean(checked))}
																	/>
																	<View class='flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted overflow-hidden'>
																		<If
																			when={model().icon}
																			else={
																				<If
																					when={
																						iconStore.getProviderIcon(model().provider.name, model().model_id)?.type === 'svg'
																					}
																					else={<Bot class='h-4 w-4 text-muted-foreground' accessibilityElementsHidden />}
																				>
																					<Markup
																						class='shrink h-4 w-4 flex items-center justify-center [&>svg]:h-full [&>svg]:w-full text-muted-foreground'
																						html={sanitizeSvg(
																							iconStore.getProviderIcon(model().provider.name, model().model_id)?.icon ?? ''
																						)}
																						accessibilityElementsHidden
																					/>
																				</If>
																			}
																		>
																			<HtmlImg class='shrink h-4 w-4 rounded object-cover' src={model().icon} alt='' />
																		</If>
																	</View>
																	<View class='block min-w-0 flex-1'>
																		<Text class='block truncate text-sm text-foreground'>{model().display_name}</Text>
																		<Text class='block truncate text-xs text-muted-foreground'>
																			{model().provider.name}
																			{' · '}
																			{model().model_id}
																		</Text>
																	</View>
																</HtmlLabel>
															)}
														</Each>
														<View
															class='flex h-6 items-center justify-center'
															ref={(el: any) => {
																modelSentinel.value = dom(el);
															}}
														>
															<If when={unref(modelsLoadingMore)}>
																<Loader2 class='h-4 w-4 animate-spin text-muted-foreground' />
															</If>
														</View>
													</>
												}
											>
												<View class='block space-y-2'>
													<Each of={each(5)} key={n => n}>
														{n => <ShadSkeleton class='h-10 w-full' />}
													</Each>
												</View>
											</If>
										</Scroll>
									</View>
								</If>
							</ShadTabsContent>
							<ShadTabsContent class='mt-4 rounded-lg border border-border bg-card' value='routing'>
								<View class='block border-b border-border p-3 space-y-1.5'>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.provider_selector.label')}</Text>
									</ShadLabel>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.teams.provider_selector.hint')}
									</Text>
									<ShadSelect
										modelValue={selectorMode.value}
										onUpdateModelValue={($value: any) => {
											selectorMode.value = $value;
										}}
										disabled={locked.value}
									>
										<ShadSelectTrigger class='w-64' testID='team-provider-selector'>
											<ShadSelectValue />
										</ShadSelectTrigger>
										<ShadSelectContent>
											<ShadSelectItem value='inherit'>
												<Text>{store.getTranslation('settings.teams.provider_selector.inherit')}</Text>
											</ShadSelectItem>
											<ShadSelectItem value='on'>
												<Text>{store.getTranslation('settings.teams.provider_selector.on')}</Text>
											</ShadSelectItem>
											<ShadSelectItem value='off'>
												<Text>{store.getTranslation('settings.teams.provider_selector.off')}</Text>
											</ShadSelectItem>
										</ShadSelectContent>
									</ShadSelect>
								</View>
								<View class='block p-3 space-y-1.5'>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.allowed_providers.label')}</Text>
									</ShadLabel>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.teams.allowed_providers.hint')}
									</Text>
									<ProviderAllowlistEditor
										modelValue={form.provider_routing.allowed_providers}
										onUpdateModelValue={($value: any) => {
											form.provider_routing.allowed_providers = $value;
										}}
										within={store.base?.provider_routing.allowed_providers ?? null}
										disabled={locked.value}
										canSync={store.hasPermission(ADMIN_CONFIG_EDIT)}
										testId='team-allowed-providers'
									/>
								</View>
							</ShadTabsContent>
						</ShadTabs>
					</View>
				</If>
			</View>
			<ShadDialog
				open={createOpen.value}
				onUpdateOpen={($value: any) => {
					createOpen.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-[460px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('settings.teams.create')}</Text>
						</ShadDialogTitle>
					</ShadDialogHeader>
					<View class='block space-y-4 py-2'>
						<View class='block space-y-1.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.name')}</Text>
							</ShadLabel>
							<ShadInput
								modelValue={createForm.name}
								onUpdateModelValue={($value: any) => {
									createForm.name = $value;
								}}
							/>
						</View>
						<View class='block space-y-1.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.description_field')}</Text>
							</ShadLabel>
							<ShadTextarea
								modelValue={createForm.description}
								onUpdateModelValue={($value: any) => {
									createForm.description = $value;
								}}
								rows='3'
							/>
						</View>
						<View class='flex items-start gap-3 rounded-md border border-border/60 bg-muted/30 p-3'>
							<ShadSwitch
								class='mt-0.5'
								modelValue={createForm.allow_all_models}
								onUpdateModelValue={($value: any) => {
									createForm.allow_all_models = $value;
								}}
							/>
							<View class='shrink min-w-auto block space-y-0.5'>
								<ShadLabel class='cursor-pointer'>
									<Text class='shrink min-w-auto'>{store.getTranslation('settings.teams.allow_all_models')}</Text>
								</ShadLabel>
								<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
									{store.getTranslation('settings.teams.allow_all_models_hint')}
								</Text>
							</View>
						</View>
					</View>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								createOpen.value = false;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton disabled={saving.value || !createForm.name.trim()} onClick={createTeam}>
							<If when={saving.value}>
								<Loader2 class='h-4 w-4 animate-spin' />
							</If>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.create')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
			<ShadDialog
				open={deleteOpen.value}
				onUpdateOpen={($value: any) => {
					deleteOpen.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-[440px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('common.delete')}</Text>
						</ShadDialogTitle>
					</ShadDialogHeader>
					<Text class='py-2 text-sm text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('settings.teams.confirm_delete')}
					</Text>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								deleteOpen.value = false;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton variant='destructive' disabled={saving.value} onClick={deleteSelected}>
							<If when={saving.value}>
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
