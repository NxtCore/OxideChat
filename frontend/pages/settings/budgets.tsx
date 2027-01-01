import {View, Text, Scroll} from 'nsh';
import {unref, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {WideScroll, HtmlButton, WrapRow} from '../../ui/html';
import SettingsPage from '../../components/settings/SettingsPage';
import SettingsAssignmentPicker from '../../components/settings/AssignmentPicker';
import ConfigFileBadge from '../../components/settings/ConfigFileBadge';
import ConfigFileNotice from '../../components/settings/ConfigFileNotice';
import {
	ShadButton,
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
	ShadTabsContent,
	ShadInput,
	ShadSkeleton,
	ShadTable,
	ShadTableCaption,
	ShadTableHeader,
	ShadTableRow,
	ShadTableHead,
	ShadTableBody,
	ShadTableCell,
	ShadFormField,
	ShadLabel,
	ShadTextarea,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadCheckbox,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadDialogFooter,
} from '../../ui';
import {ADMIN_BUDGETS_EDIT} from '../../../legacy/types/generated/permissions';
import {ChevronDown, Loader2, Plus, RefreshCcw, RotateCcw, Trash2, Wallet} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useBudgetStore} from '../../stores/budgetStore';
import type {Budget, BudgetPayload, BudgetResetEvent, BudgetResetPayload, EffectiveBudget, ManagedBudget, UserBudgetOverview} from '../../../legacy/types/budgets';
import type {AssignmentOption} from '../../../legacy/types/assignments';
import {useRoute} from '../../lib/nuxt';
import {reactive, ref, computed, watch, onScopeDispose, onMounted} from '../../lib/vue';
import {useAssignments} from '../../composables/useAssignments';
import {useSettingsForm} from '../../composables/useSettingsForm';
import {formatDateTime, formatMoney} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

type BudgetsTab = 'users' | 'teams' | 'budgets' | 'history';

export const meta: any = {titleKey: 'settings.tabs.budgets', titleFallback: 'Budgets'};

export default function PagesSettingsBudgets(props: ComponentProps) {
	const store = useMainStore();
	const route = useRoute();
	const budgetStore = useBudgetStore();

	const tabReady = reactive<Record<BudgetsTab, boolean>>({
		users: false,
		teams: false,
		budgets: false,
		history: false,
	});
	const staleTabs = new Set<BudgetsTab>(['users', 'teams', 'budgets', 'history']);
	const tabLoads = new Map<BudgetsTab, Promise<void>>();
	const activeTab = ref<BudgetsTab>('users');
	const selected = ref<ManagedBudget | null>(null);
	const expandedUsers = ref(new Set<string>());

	const {
		data: assignmentData,
		targets: assignmentTargets,
		load: loadAssignments,
		stage: stageAssignments,
		reset: resetAssignments,
		part: assignmentsPart,
	} = useAssignments({saved: onAssignmentsSaved});
	const userOverviewSearch = ref('');
	const teamOverviewSearch = ref('');
	const resetOpen = ref(false);
	const resetPayload = ref<BudgetResetPayload>({});
	const resetLabel = ref('');
	const resetReason = ref('');
	const resetKind = ref<'all' | 'pooled' | 'per_user'>('all');
	const createOpen = ref(false);
	const creating = ref(false);
	const createForm = reactive({name: '', amount: '10.0000', kind: 'pooled' as BudgetPayload['kind'], interval: 'monthly' as BudgetPayload['interval']});

	const form = reactive<BudgetPayload & {description: string | null}>({
		name: '',
		description: null,
		amount: '10.0000',
		kind: 'pooled',
		interval: 'monthly',
		reset_strategy: 'calendar',
		on_exceed: 'block',
		is_enabled: true,
	});

	const canEdit = computed(() => store.hasPermission(ADMIN_BUDGETS_EDIT));
	const isManaged = computed(() => selected.value?.managed_by_config_file ?? false);
	const canEditSettings = computed(() => canEdit.value && !isManaged.value);

	const settingsForm = useSettingsForm({
		value: () => form,
		restore: saved => Object.assign(form, saved),
		canEdit: () => canEditSettings.value && selected.value !== null,
		savedKey: 'settings.budgets.save_success',
		errorKey: 'settings.budgets.save_error',
		save: saveBudget,
	});
	settingsForm.register(assignmentsPart);

	const filteredUserOverview = computed(() => budgetStore.userOverview);

	let userSearchTimer: ReturnType<typeof setTimeout> | null = null;
	watch(userOverviewSearch, value => {
		if (userSearchTimer) clearTimeout(userSearchTimer);
		userSearchTimer = setTimeout(() => {
			budgetStore.fetchUserOverview({page: 1, search: value}).catch(console.error);
		}, 250);
	});

	onScopeDispose(() => {
		if (userSearchTimer) clearTimeout(userSearchTimer);
	});

	async function goToUserOverviewPage(page: number) {
		if (page < 1) return;
		await budgetStore.fetchUserOverview({page, search: userOverviewSearch.value});
	}

	const filteredTeamOverview = computed(() => {
		const q = teamOverviewSearch.value.trim().toLowerCase();
		return q ? budgetStore.teamOverview.filter(row => row.team_name.toLowerCase().includes(q)) : budgetStore.teamOverview;
	});

	function fillForm(budget: Budget) {
		form.name = budget.name;
		form.description = budget.description;
		form.amount = budget.amount;
		form.kind = budget.kind;
		form.interval = budget.interval;
		form.reset_strategy = budget.reset_strategy;
		form.on_exceed = budget.on_exceed;
		form.is_enabled = budget.is_enabled;
	}

	async function selectBudget(budget: ManagedBudget) {
		if (budget.id === selected.value?.id || !(await settingsForm.confirmDiscard())) return;
		await loadBudget(budget);
	}

	async function loadBudget(budget: ManagedBudget) {
		selected.value = budget;
		fillForm(budget);
		settingsForm.markSaved();
		await loadAssignments(assignmentsPath(budget.id));
	}

	function decisionClass(decision: string) {
		if (decision === 'block') return 'bg-destructive/10 text-destructive';
		if (decision === 'warn') return 'bg-warning/10 text-warning';
		return 'bg-success/10 text-success';
	}

	function sourceLabel(budget: EffectiveBudget) {
		return budget.team_id ? store.getTranslation('settings.budgets.team_budget') : store.getTranslation('settings.budgets.user_budget');
	}

	function resetText(budget: {resets_at: string | null; budget: Budget}) {
		if (budget.resets_at) return formatDateTime(budget.resets_at);
		return store.getTranslation(budget.budget.reset_strategy === 'rolling' ? 'settings.budgets.rolling_window' : 'settings.budgets.no_reset');
	}

	function toggleUser(userId: string) {
		const next = new Set(expandedUsers.value);
		if (next.has(userId)) next.delete(userId);
		else next.add(userId);
		expandedUsers.value = next;
	}

	function openReset(payload: BudgetResetPayload, label: string) {
		resetPayload.value = payload;
		resetLabel.value = label;
		resetReason.value = '';
		resetKind.value = 'all';
		resetOpen.value = true;
	}

	function resetUserRow(row: UserBudgetOverview) {
		if (row.budgets.length === 1) {
			const budget = row.budgets[0];
			openReset({assignment_id: budget.assignment_id, user_id: row.user_id}, `${row.user_label} · ${budget.budget.name}`);
			return;
		}
		openReset({user_id: row.user_id}, row.user_label);
	}

	async function confirmReset() {
		try {
			await budgetStore.resetBudget({
				...resetPayload.value,
				kind: resetKind.value === 'all' ? null : resetKind.value,
				reason: resetReason.value || null,
			});
			resetOpen.value = false;
			await refreshAfterWrite(['users', 'teams', 'history']).catch(console.error);
			store.toast(store.getTranslation('settings.budgets.reset_success'), {type: 'success'});
		} catch {
			store.toast(store.getTranslation('settings.budgets.reset_error'), {type: 'error'});
		}
	}

	function resetScopeLabel(event: BudgetResetEvent) {
		if (event.assignment_id) return store.getTranslation('settings.budgets.assignment');
		if (event.user_label) return event.user_label;
		if (event.team_name) return event.team_name;
		return store.getTranslation('settings.budgets.budget');
	}

	async function openCreate() {
		if (!(await settingsForm.confirmDiscard())) return;
		Object.assign(createForm, {name: '', amount: '10.0000', kind: 'pooled', interval: 'monthly'});
		createOpen.value = true;
	}

	async function createBudget() {
		creating.value = true;
		try {
			const budget = await budgetStore.createBudget({
				...createForm,
				name: createForm.name.trim(),
				description: null,
				reset_strategy: 'calendar',
				on_exceed: 'block',
				is_enabled: true,
			});
			createOpen.value = false;
			tabReady.budgets = true;
			staleTabs.delete('budgets');
			activeTab.value = 'budgets';
			await loadBudget(budget);
			await refreshAfterWrite(['users', 'teams']);
			store.toast(store.getTranslation('settings.budgets.create_success'), {type: 'success'});
		} catch {
			store.toast(store.getTranslation('settings.budgets.create_error'), {type: 'error'});
		} finally {
			creating.value = false;
		}
	}

	async function saveBudget() {
		if (!selected.value) return;
		const budget = await budgetStore.updateBudget(selected.value.id, {...form});
		selected.value = budget;
		fillForm(budget);
		await refreshAfterWrite(['users', 'teams', 'history']).catch(console.error);
	}

	async function deleteBudget() {
		if (!selected.value) return;
		try {
			await budgetStore.deleteBudget(selected.value.id);
			selected.value = budgetStore.budgets[0] ?? null;
			if (selected.value) await loadBudget(selected.value);
			resetAssignments();
			settingsForm.markSaved();
			await refreshAfterWrite(['users', 'teams', 'history']).catch(console.error);
			store.toast(store.getTranslation('settings.budgets.delete_success'), {type: 'success'});
		} catch {
			store.toast(store.getTranslation('settings.budgets.delete_error'), {type: 'error'});
		}
	}

	function describeAssignment(target: AssignmentOption) {
		const key = target.kind === 'team' ? `team_${selected.value?.kind}` : 'user';
		return store.getTranslation(`settings.budgets.assign.effect_${key}`);
	}

	function assignmentsPath(budgetId: string) {
		return `/api/v1/admin/budgets/${budgetId}/assignments`;
	}

	async function refreshAfterWrite(tabs: BudgetsTab[]) {
		for (const tab of tabs) staleTabs.add(tab);
		const tab = activeTab.value;
		if (!tabs.includes(tab)) return;
		await tabLoads.get(tab)?.catch(() => {});
		await loadTab(tab);
	}

	async function onAssignmentsSaved() {
		await refreshAfterWrite(['users', 'teams', 'history']).catch(console.error);
	}

	async function fetchTab(tab: BudgetsTab) {
		staleTabs.delete(tab);
		try {
			if (tab === 'users') {
				await budgetStore.fetchUserOverview({page: tabReady.users ? budgetStore.userOverviewPage : 1, search: userOverviewSearch.value});
			} else if (tab === 'teams') {
				await budgetStore.fetchTeamOverview();
			} else if (tab === 'history') {
				await budgetStore.fetchResetHistory();
			} else {
				await budgetStore.fetchBudgets();
				if (settingsForm.isDirty) return;
				const wantedId = selected.value?.id ?? route.query.budget;
				const target = budgetStore.budgets.find(budget => budget.id === wantedId) ?? budgetStore.budgets[0];
				if (target) {
					await loadBudget(target);
				} else {
					selected.value = null;
					resetAssignments();
					settingsForm.markSaved();
				}
			}
		} catch (error) {
			staleTabs.add(tab);
			throw error;
		} finally {
			tabReady[tab] = true;
			tabLoads.delete(tab);
		}
	}

	function loadTab(tab: BudgetsTab) {
		const running = tabLoads.get(tab);
		if (running) return running;
		const load = fetchTab(tab);
		tabLoads.set(tab, load);
		return load;
	}

	async function ensureTabLoaded(tab: BudgetsTab) {
		const running = tabLoads.get(tab);
		if (running) await running;
		if (staleTabs.has(tab)) await loadTab(tab);
	}

	async function refreshActiveTab() {
		if (activeTab.value === 'budgets' && !(await settingsForm.confirmDiscard())) return;
		for (const tab of Object.keys(tabReady) as BudgetsTab[]) {
			if (tab !== activeTab.value) staleTabs.add(tab);
		}
		await loadTab(activeTab.value);
	}

	watch(activeTab, tab => {
		ensureTabLoaded(tab).catch(console.error);
	});

	onMounted(async () => {
		if (route.query.budget) {
			await loadTab('budgets').catch(console.error);
			if (budgetStore.budgets.some(budget => budget.id === route.query.budget)) {
				activeTab.value = 'budgets';
				return;
			}
		}
		await ensureTabLoaded(activeTab.value);
	});

	return (
		<SettingsPage
			title={store.getTranslation('settings.tabs.budgets')}
			description={store.getTranslation('settings.budgets.description')}
			form={unref(settingsForm)}
			actionsSlot={() => (
				<>
					<ShadButton class='gap-2' variant='outline' size='sm' onClick={refreshActiveTab}>
						<RefreshCcw class='h-4 w-4' />
						<Text class='shrink min-w-auto'>{store.getTranslation('common.refresh')}</Text>
					</ShadButton>
					<If when={canEdit.value}>
						<ShadButton class='gap-2' variant='default' size='sm' testID='budget-create' onClick={openCreate}>
							<Plus class='h-4 w-4' />
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.create')}</Text>
						</ShadButton>
					</If>
				</>
			)}
		>
			<ShadTabs
				class='w-full'
				modelValue={activeTab.value}
				onUpdateModelValue={($value: any) => {
					activeTab.value = $value;
				}}
			>
				<ShadTabsList class='mb-4 grid w-full grid-cols-4 md:w-[34rem]'>
					<ShadTabsTrigger value='users'>
						<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.tab_users')}</Text>
					</ShadTabsTrigger>
					<ShadTabsTrigger value='teams'>
						<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.tab_teams')}</Text>
					</ShadTabsTrigger>
					<ShadTabsTrigger value='budgets'>
						<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.tab_budgets')}</Text>
					</ShadTabsTrigger>
					<ShadTabsTrigger value='history'>
						<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.tab_history')}</Text>
					</ShadTabsTrigger>
				</ShadTabsList>
				<ShadTabsContent class='mt-0 space-y-4' value='users'>
					<View class='flex flex-col gap-3 md:flex-row md:items-center md:justify-between'>
						<ShadInput
							class='md:max-w-sm'
							modelValue={userOverviewSearch.value}
							onUpdateModelValue={($value: any) => {
								userOverviewSearch.value = $value;
							}}
							accessibilityLabel={store.getTranslation('settings.budgets.search_users')}
							placeholder={store.getTranslation('settings.budgets.search_users')}
						/>
						<Text class='shrink text-sm text-muted-foreground'>
							{store.getTranslation('settings.budgets.user_count', {count: filteredUserOverview.value.length})}
						</Text>
					</View>
					<If
						when={!tabReady.users}
						else={
							<WideScroll class='rounded-lg border border-border bg-card' contentClass='block'>
								<If
									when={filteredUserOverview.value.length === 0}
									else={
										<ShadTable class='min-w-[55rem]' testID='budget-users-table'>
											<ShadTableCaption class={cx('sr-only')}>
												<Text>{store.getTranslation('settings.budgets.tab_users')}</Text>
											</ShadTableCaption>
											<ShadTableHeader>
												<ShadTableRow>
													<ShadTableHead scope='col'>
														<Text>{store.getTranslation('settings.budgets.user')}</Text>
													</ShadTableHead>
													<ShadTableHead scope='col'>
														<Text>{store.getTranslation('settings.budgets.teams')}</Text>
													</ShadTableHead>
													<ShadTableHead scope='col'>
														<Text>{store.getTranslation('settings.budgets.effective_budgets')}</Text>
													</ShadTableHead>
													<ShadTableHead scope='col'>
														<Text>{store.getTranslation('settings.budgets.used')}</Text>
													</ShadTableHead>
													<ShadTableHead scope='col'>
														<Text>{store.getTranslation('settings.budgets.remaining')}</Text>
													</ShadTableHead>
													<ShadTableHead scope='col'>
														<Text>{store.getTranslation('settings.budgets.actions')}</Text>
													</ShadTableHead>
												</ShadTableRow>
											</ShadTableHeader>
											<ShadTableBody>
												<Each of={each(filteredUserOverview.value)} key={row => row.user_id}>
													{row => (
														<>
															<ShadTableRow>
																<ShadTableCell class='min-w-0'>
																	<Text class='truncate font-medium text-foreground'>{row().user_label}</Text>
																	<Text class='text-xs text-muted-foreground'>
																		{store.getTranslation('settings.budgets.budget_count_label', {count: row().budgets.length})}
																	</Text>
																</ShadTableCell>
																<ShadTableCell nowrap={false}>
																	<WrapRow class='min-w-0 gap-1'>
																		<Each of={each(row().teams.slice(0, 2))} key={team => team.id}>
																			{team => (
																				<Text class='shrink min-w-auto rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground'>
																					{team().name}
																				</Text>
																			)}
																		</Each>
																		<If when={row().teams.length > 2}>
																			<Text class='shrink min-w-auto rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground'>
																				{'+'}
																				{row().teams.length - 2}
																			</Text>
																		</If>
																	</WrapRow>
																</ShadTableCell>
																<ShadTableCell class='min-w-0 space-y-1'>
																	<Each of={each(row().budgets.slice(0, 2))} key={budget => budget.assignment_id}>
																		{budget => (
																			<View class='flex items-center gap-2'>
																				<Text class='shrink truncate'>{budget().budget.name}</Text>
																				<Text class='min-w-auto shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground'>
																					{budget().budget.kind}
																				</Text>
																			</View>
																		)}
																	</Each>
																	<If when={row().budgets.length > 2}>
																		<Text class='text-xs text-muted-foreground'>
																			{'+'}
																			{row().budgets.length - 2}
																		</Text>
																	</If>
																	<If when={row().budgets.length === 0}>
																		<Text class='text-muted-foreground'>{'—'}</Text>
																	</If>
																</ShadTableCell>
																<ShadTableCell>
																	<Text>{formatMoney(row().spent)}</Text>
																</ShadTableCell>
																<ShadTableCell>
																	<Text>
																		<If
																			when={row().budgets.length === 0}
																			else={
																				<Text
																					class={cx(
																						'whitespace-nowrap',
																						Number(row().remaining) <= 0 ? 'text-destructive' : 'text-foreground'
																					)}
																				>
																					{formatMoney(row().remaining)}
																				</Text>
																			}
																		>
																			<Text class='text-muted-foreground'>{store.getTranslation('settings.budgets.no_limit')}</Text>
																		</If>
																	</Text>
																</ShadTableCell>
																<ShadTableCell>
																	<If when={row().budgets.length}>
																		<View class='flex items-center gap-1'>
																			<If when={canEdit.value}>
																				<ShadButton
																					class='gap-2'
																					variant='outline'
																					size='sm'
																					onClick={() => {
																						resetUserRow(row());
																					}}
																				>
																					<RotateCcw class='h-4 w-4' accessibilityElementsHidden />
																					<Text class='shrink min-w-auto'>
																						{store.getTranslation('settings.budgets.reset')}
																					</Text>
																				</ShadButton>
																			</If>
																			<ShadButton
																				class='h-8 w-8'
																				variant='ghost'
																				size='icon'
																				accessibilityLabel={store.getTranslation('settings.budgets.toggle_details', {
																					user: row().user_label,
																				})}
																				onClick={() => {
																					toggleUser(row().user_id);
																				}}
																				accessibilityState={{expanded: expandedUsers.value.has(row().user_id)}}
																			>
																				<ChevronDown
																					class={cx(
																						'h-4 w-4 transition-transform',
																						expandedUsers.value.has(row().user_id) ? 'rotate-180' : ''
																					)}
																					accessibilityElementsHidden
																				/>
																			</ShadButton>
																		</View>
																	</If>
																</ShadTableCell>
															</ShadTableRow>
															<If when={expandedUsers.value.has(row().user_id)}>
																<ShadTableRow class='bg-muted/20'>
																	<ShadTableCell class='px-4 py-3' colspan='6'>
																		<View class='grid gap-2'>
																			<Each of={each(row().budgets)} key={budget => budget.assignment_id}>
																				{budget => (
																					<View class='shrink grid gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm md:grid-cols-[1.4fr_7rem_7rem_7rem_9rem_4rem] md:items-center'>
																						<View class='shrink block min-w-0'>
																							<Text class='truncate font-medium'>{budget().budget.name}</Text>
																							<Text class='text-xs text-muted-foreground'>
																								{budget().budget.kind}
																								{' · '}
																								{budget().budget.interval}
																								{' · '}
																								{sourceLabel(budget())}
																							</Text>
																						</View>
																						<Text class='shrink whitespace-nowrap'>{formatMoney(budget().spent)}</Text>
																						<Text class='shrink whitespace-nowrap'>{formatMoney(budget().amount)}</Text>
																						<Text class='shrink whitespace-nowrap'>{formatMoney(budget().remaining)}</Text>
																						<Text class='shrink text-xs text-muted-foreground'>{resetText(budget())}</Text>
																						<If when={canEdit.value}>
																							<ShadButton
																								class='gap-2'
																								variant='outline'
																								size='sm'
																								accessibilityLabel={`${store.getTranslation('settings.budgets.reset')} ${budget().budget.name}`}
																								onClick={() => {
																									openReset(
																										{assignment_id: budget().assignment_id, user_id: row().user_id},
																										`${row().user_label} · ${budget().budget.name}`
																									);
																								}}
																							>
																								<RotateCcw class='h-3.5 w-3.5' accessibilityElementsHidden />
																							</ShadButton>
																						</If>
																					</View>
																				)}
																			</Each>
																		</View>
																	</ShadTableCell>
																</ShadTableRow>
															</If>
														</>
													)}
												</Each>
											</ShadTableBody>
										</ShadTable>
									}
								>
									<Text class='p-6 text-center text-sm text-muted-foreground'>{store.getTranslation('settings.budgets.no_user_budgets')}</Text>
								</If>
								<If when={budgetStore.userOverviewPage > 1 || budgetStore.userOverviewHasMore}>
									<View class='flex items-center justify-between px-4 py-2 text-sm text-muted-foreground'>
										<Text class='shrink min-w-auto'>{budgetStore.userOverviewPage}</Text>
										<View class='shrink min-w-auto flex items-center gap-2'>
											<ShadButton
												variant='outline'
												size='sm'
												disabled={budgetStore.userOverviewPage <= 1}
												onClick={() => {
													goToUserOverviewPage(budgetStore.userOverviewPage - 1);
												}}
											>
												<Text class='shrink min-w-auto'>{store.getTranslation('common.previous')}</Text>
											</ShadButton>
											<ShadButton
												variant='outline'
												size='sm'
												disabled={!budgetStore.userOverviewHasMore}
												onClick={() => {
													goToUserOverviewPage(budgetStore.userOverviewPage + 1);
												}}
											>
												<Text class='shrink min-w-auto'>{store.getTranslation('common.next')}</Text>
											</ShadButton>
										</View>
									</View>
								</If>
							</WideScroll>
						}
					>
						<View class='block space-y-2'>
							<Each of={each(4)} key={i => i}>
								{i => <ShadSkeleton class='h-14 w-full rounded-lg' />}
							</Each>
						</View>
					</If>
				</ShadTabsContent>
				<ShadTabsContent class='mt-0 space-y-4' value='teams'>
					<ShadInput
						class='md:max-w-sm'
						modelValue={teamOverviewSearch.value}
						onUpdateModelValue={($value: any) => {
							teamOverviewSearch.value = $value;
						}}
						accessibilityLabel={store.getTranslation('settings.budgets.search_teams')}
						placeholder={store.getTranslation('settings.budgets.search_teams')}
					/>
					<If
						when={!tabReady.teams}
						else={
							<View class='grid gap-3'>
								<Each of={each(filteredTeamOverview.value)} key={team => team.team_id}>
									{team => (
										<View class='shrink block rounded-lg border border-border bg-card p-4'>
											<View class='flex flex-col gap-3 md:flex-row md:items-start md:justify-between'>
												<View class='shrink block'>
													<Text class='font-semibold text-foreground' role='header' accessibilityLevel={3}>
														{team().team_name}
													</Text>
													<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
														{store.getTranslation('settings.budgets.member_count', {count: team().member_count})}
														{' · '}
														{store.getTranslation('settings.budgets.budget_count_label', {count: team().budgets.length})}
													</Text>
												</View>
												<View class='shrink flex flex-wrap items-center gap-2 text-sm'>
													<Text class='shrink min-w-auto'>
														{formatMoney(team().spent)} {store.getTranslation('settings.budgets.used')}
													</Text>
													<Text class='shrink min-w-auto text-muted-foreground'>{'·'}</Text>
													<Text class='shrink min-w-auto'>
														{formatMoney(team().remaining)} {store.getTranslation('settings.budgets.remaining')}
													</Text>
													<If when={canEdit.value}>
														<ShadButton
															class='gap-2'
															variant='outline'
															size='sm'
															onClick={() => {
																openReset({team_id: team().team_id}, team().team_name);
															}}
														>
															<RotateCcw class='h-4 w-4' accessibilityElementsHidden />
															<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.reset')}</Text>
														</ShadButton>
													</If>
												</View>
											</View>
											<View class='mt-3 grid gap-2'>
												<Each of={each(team().budgets)} key={budget => budget.assignment_id}>
													{budget => (
														<View class='shrink grid gap-2 rounded-md border border-border px-3 py-2 text-sm md:grid-cols-[1.4fr_7rem_7rem_8rem_6rem] md:items-center'>
															<View class='shrink block'>
																<Text class='font-medium'>{budget().budget.name}</Text>
																<Text class='text-xs text-muted-foreground'>
																	{budget().budget.kind}
																	{' · '}
																	{budget().budget.interval}
																	{' · '}
																	{budget().affected_users} {store.getTranslation('settings.budgets.affected_users')}
																</Text>
															</View>
															<Text class='shrink whitespace-nowrap'>{formatMoney(budget().spent)}</Text>
															<Text class='shrink whitespace-nowrap'>{formatMoney(budget().remaining)}</Text>
															<Text class='shrink text-xs text-muted-foreground'>{resetText(budget())}</Text>
															<If when={canEdit.value}>
																<ShadButton
																	class='gap-2'
																	variant='ghost'
																	size='sm'
																	accessibilityLabel={`${store.getTranslation('settings.budgets.reset')} ${budget().budget.name}`}
																	onClick={() => {
																		openReset({assignment_id: budget().assignment_id}, budget().budget.name);
																	}}
																>
																	<RotateCcw class='h-3.5 w-3.5' accessibilityElementsHidden />
																</ShadButton>
															</If>
														</View>
													)}
												</Each>
											</View>
										</View>
									)}
								</Each>
								<If when={filteredTeamOverview.value.length === 0}>
									<Text class='shrink rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground'>
										{store.getTranslation('settings.budgets.no_team_budgets')}
									</Text>
								</If>
							</View>
						}
					>
						<View class='block space-y-2'>
							<Each of={each(3)} key={i => i}>
								{i => <ShadSkeleton class='h-24 w-full rounded-lg' />}
							</Each>
						</View>
					</If>
				</ShadTabsContent>
				<ShadTabsContent class='mt-0' value='budgets'>
					<If
						when={tabReady.budgets && budgetStore.budgets.length === 0}
						else={
							<View class='grid grid-cols-1 gap-4 lg:grid-cols-[19rem_1fr]'>
								<View class='shrink block space-y-3'>
									<If
										when={!tabReady.budgets}
										else={
											<View class='block space-y-2'>
												<Each of={each(budgetStore.budgets)} key={budget => budget.id}>
													{budget => (
														<HtmlButton
															class={cx(
																'border-border w-full rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
																selected.value?.id === budget().id
																	? 'border-primary/60 bg-accent/40'
																	: 'border-border bg-card hover:border-primary/40 hover:bg-accent/10'
															)}
															type='button'
															testID={`budget-item-${budget().id}`}
															onClick={() => {
																selectBudget(budget());
															}}
														>
															<View class='flex items-center justify-between gap-2'>
																<Text class='shrink truncate font-medium text-foreground'>{budget().name}</Text>
																<Text
																	class={cx(
																		'min-w-auto shrink-0 rounded-full px-2 py-0.5 text-xs font-medium',
																		decisionClass(budget().on_exceed)
																	)}
																>
																	{budget().on_exceed}
																</Text>
															</View>
															<View class='mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
																<Text class='shrink min-w-auto font-medium text-foreground whitespace-nowrap'>
																	{formatMoney(budget().amount)}
																</Text>
																<Text class='shrink min-w-auto'>{'·'}</Text>
																<Text class='shrink min-w-auto'>{budget().kind}</Text>
																<Text class='shrink min-w-auto'>{'·'}</Text>
																<Text class='shrink min-w-auto'>{budget().interval}</Text>
																<If when={budget().managed_by_config_file}>
																	<View class='ml-auto'>
																		<ConfigFileBadge />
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
											<Each of={each(4)} key={i => i}>
												{i => <ShadSkeleton class='h-16 w-full rounded-lg' />}
											</Each>
										</View>
									</If>
								</View>
								<If when={selected.value}>
									<View class='shrink block space-y-4'>
										<If when={isManaged.value}>
											<ConfigFileNotice hint='budget' testID='budget-config-file' />
										</If>
										<View class='block rounded-lg border border-border bg-card p-4'>
											<View class='mb-4 flex items-center justify-between gap-2'>
												<Text class='shrink min-w-auto text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
													{store.getTranslation('settings.budgets.settings')}
												</Text>
												<If when={canEditSettings.value}>
													<View class='shrink min-w-auto flex items-center gap-2'>
														<ShadButton
															class='text-destructive hover:text-destructive'
															variant='outline'
															size='sm'
															accessibilityLabel={store.getTranslation('common.delete')}
															testID='budget-delete'
															onClick={deleteBudget}
														>
															<Trash2 class='h-4 w-4' accessibilityElementsHidden />
														</ShadButton>
													</View>
												</If>
											</View>
											<View class='grid gap-4 md:grid-cols-2'>
												<ShadFormField>
													<ShadLabel>
														<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.name')}</Text>
													</ShadLabel>
													<ShadInput
														modelValue={form.name}
														onUpdateModelValue={($value: any) => {
															form.name = $value;
														}}
														disabled={!canEditSettings.value}
														testID='budget-name'
													/>
												</ShadFormField>
												<ShadFormField>
													<ShadLabel>
														<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.amount')}</Text>
													</ShadLabel>
													<ShadInput
														modelValue={form.amount}
														onUpdateModelValue={($value: any) => {
															form.amount = $value;
														}}
														disabled={!canEditSettings.value}
														type='number'
														step='0.0001'
													/>
												</ShadFormField>
												<ShadFormField class='md:col-span-2'>
													<ShadLabel>
														<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.notes')}</Text>
													</ShadLabel>
													<ShadTextarea
														modelValue={form.description ?? ''}
														disabled={!canEditSettings.value}
														rows='2'
														onUpdateModelValue={($event: any) => {
															form.description = $event || null;
														}}
													/>
												</ShadFormField>
												<ShadFormField>
													<ShadLabel>
														<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.kind')}</Text>
													</ShadLabel>
													<ShadSelect
														modelValue={form.kind}
														onUpdateModelValue={($value: any) => {
															form.kind = $value;
														}}
														disabled={!canEditSettings.value}
													>
														<ShadSelectTrigger class='w-full'>
															<ShadSelectValue />
														</ShadSelectTrigger>
														<ShadSelectContent>
															<ShadSelectItem value='pooled'>
																<Text>pooled</Text>
															</ShadSelectItem>
															<ShadSelectItem value='per_user'>
																<Text>per_user</Text>
															</ShadSelectItem>
														</ShadSelectContent>
													</ShadSelect>
												</ShadFormField>
												<ShadFormField>
													<ShadLabel>
														<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.interval')}</Text>
													</ShadLabel>
													<ShadSelect
														modelValue={form.interval}
														onUpdateModelValue={($value: any) => {
															form.interval = $value;
														}}
														disabled={!canEditSettings.value}
													>
														<ShadSelectTrigger class='w-full'>
															<ShadSelectValue />
														</ShadSelectTrigger>
														<ShadSelectContent>
															<ShadSelectItem value='daily'>
																<Text>daily</Text>
															</ShadSelectItem>
															<ShadSelectItem value='weekly'>
																<Text>weekly</Text>
															</ShadSelectItem>
															<ShadSelectItem value='monthly'>
																<Text>monthly</Text>
															</ShadSelectItem>
															<ShadSelectItem value='total'>
																<Text>total</Text>
															</ShadSelectItem>
														</ShadSelectContent>
													</ShadSelect>
												</ShadFormField>
												<ShadFormField>
													<ShadLabel>
														<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.reset_strategy')}</Text>
													</ShadLabel>
													<ShadSelect
														modelValue={form.reset_strategy}
														onUpdateModelValue={($value: any) => {
															form.reset_strategy = $value;
														}}
														disabled={!canEditSettings.value}
													>
														<ShadSelectTrigger class='w-full'>
															<ShadSelectValue />
														</ShadSelectTrigger>
														<ShadSelectContent>
															<ShadSelectItem value='calendar'>
																<Text>calendar</Text>
															</ShadSelectItem>
															<ShadSelectItem value='rolling'>
																<Text>rolling</Text>
															</ShadSelectItem>
															<ShadSelectItem value='anchored'>
																<Text>anchored</Text>
															</ShadSelectItem>
														</ShadSelectContent>
													</ShadSelect>
												</ShadFormField>
												<ShadFormField>
													<ShadLabel>
														<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.on_exceed')}</Text>
													</ShadLabel>
													<ShadSelect
														modelValue={form.on_exceed}
														onUpdateModelValue={($value: any) => {
															form.on_exceed = $value;
														}}
														disabled={!canEditSettings.value}
													>
														<ShadSelectTrigger class='w-full'>
															<ShadSelectValue />
														</ShadSelectTrigger>
														<ShadSelectContent>
															<ShadSelectItem value='block'>
																<Text>block</Text>
															</ShadSelectItem>
															<ShadSelectItem value='warn'>
																<Text>warn</Text>
															</ShadSelectItem>
															<ShadSelectItem value='allow'>
																<Text>allow</Text>
															</ShadSelectItem>
														</ShadSelectContent>
													</ShadSelect>
												</ShadFormField>
											</View>
											<ShadFormField class='mt-4 flex items-center gap-2 space-y-0 border-t border-border pt-4'>
												<ShadCheckbox
													modelValue={form.is_enabled}
													disabled={!canEditSettings.value}
													onUpdateModelValue={checked => (form.is_enabled = Boolean(checked))}
												/>
												<ShadLabel>
													<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.enabled')}</Text>
												</ShadLabel>
											</ShadFormField>
										</View>
										<View class='block rounded-lg border border-border bg-card p-4'>
											<Text class='mb-3 text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
												{store.getTranslation('settings.budgets.assignments')}
											</Text>
											<If
												when={unref(assignmentData)}
												else={
													<View class='block space-y-2'>
														<ShadSkeleton class='h-4 w-2/3' />
														<ShadSkeleton class='h-12 w-full' />
													</View>
												}
											>
												<SettingsAssignmentPicker
													modelValue={unref(assignmentTargets)}
													context='budgets'
													disabled={!canEdit.value}
													lockedKind={isManaged.value ? 'team' : undefined}
													description={store.getTranslation(`settings.budgets.assign.description_${selected.value.kind}`)}
													describe={describeAssignment}
													emptyTitle={store.getTranslation('settings.budgets.assign.empty_title')}
													emptyHint={store.getTranslation('settings.budgets.assign.empty_hint')}
													note={store.getTranslation(`settings.budgets.assign.note_${selected.value.kind}`)}
													testId='budget-assignments'
													onUpdateModelValue={unref(stageAssignments)}
												/>
											</If>
										</View>
									</View>
								</If>
							</View>
						}
					>
						<View class='flex flex-col items-center rounded-xl border border-dashed border-border px-6 py-12 text-center' testID='budgets-empty'>
							<Wallet class='mb-4 h-10 w-10 text-primary' accessibilityElementsHidden />
							<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
								{store.getTranslation('settings.budgets.empty_title')}
							</Text>
							<Text class='shrink mt-1 max-w-md text-sm text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('settings.budgets.empty_description')}
							</Text>
						</View>
					</If>
				</ShadTabsContent>
				<ShadTabsContent class='mt-0' value='history'>
					<WideScroll class='rounded-lg border border-border bg-card' contentClass='block'>
						<View class='grid min-w-[52rem] grid-cols-[10rem_1fr_1fr_1fr_8rem_10rem] gap-3 border-b border-border px-4 py-2 text-xs font-medium text-muted-foreground'>
							<Text class='shrink'>{store.getTranslation('settings.budgets.reset_at')}</Text>
							<Text class='shrink'>{store.getTranslation('settings.budgets.scope')}</Text>
							<Text class='shrink'>{store.getTranslation('settings.budgets.budget')}</Text>
							<Text class='shrink'>{store.getTranslation('settings.budgets.reason')}</Text>
							<Text class='shrink'>{store.getTranslation('settings.budgets.kind')}</Text>
							<Text class='shrink'>{store.getTranslation('settings.budgets.reset_by')}</Text>
						</View>
						<If
							when={!tabReady.history}
							else={
								<If
									when={budgetStore.resetHistory.length === 0}
									else={
										<Each of={each(budgetStore.resetHistory)} key={event => event.id}>
											{event => (
												<View class='grid min-w-[52rem] grid-cols-[10rem_1fr_1fr_1fr_8rem_10rem] gap-3 border-b border-border px-4 py-3 text-sm last:border-b-0'>
													<Text class='shrink text-xs text-muted-foreground'>{formatDateTime(event().reset_at)}</Text>
													<Text class='shrink truncate'>{resetScopeLabel(event())}</Text>
													<Text class='shrink truncate'>{event().budget_name ?? '-'}</Text>
													<Text class='shrink truncate text-muted-foreground'>{event().reason ?? '-'}</Text>
													<Text class='shrink'>{event().kind ?? '-'}</Text>
													<Text class='shrink truncate'>{event().created_by_label ?? '-'}</Text>
												</View>
											)}
										</Each>
									}
								>
									<Text class='p-6 text-center text-sm text-muted-foreground'>{store.getTranslation('settings.budgets.no_reset_history')}</Text>
								</If>
							}
						>
							<View class='block space-y-2 p-4'>
								<Each of={each(3)} key={i => i}>
									{i => <ShadSkeleton class='h-8 w-full' />}
								</Each>
							</View>
						</If>
					</WideScroll>
				</ShadTabsContent>
			</ShadTabs>
			<ShadDialog
				open={resetOpen.value}
				onUpdateOpen={($value: any) => {
					resetOpen.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-[460px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('settings.budgets.reset_budget')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{resetLabel.value}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<View class='block space-y-4'>
						<View class='block space-y-1.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.kind_scope')}</Text>
							</ShadLabel>
							<ShadSelect
								modelValue={resetKind.value}
								onUpdateModelValue={($value: any) => {
									resetKind.value = $value;
								}}
							>
								<ShadSelectTrigger class='w-full'>
									<ShadSelectValue />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<ShadSelectItem value='all'>
										<Text>{store.getTranslation('settings.budgets.all_kinds')}</Text>
									</ShadSelectItem>
									<ShadSelectItem value='pooled'>
										<Text>pooled</Text>
									</ShadSelectItem>
									<ShadSelectItem value='per_user'>
										<Text>per_user</Text>
									</ShadSelectItem>
								</ShadSelectContent>
							</ShadSelect>
						</View>
						<View class='block space-y-1.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.reason')}</Text>
							</ShadLabel>
							<ShadTextarea
								modelValue={resetReason.value}
								onUpdateModelValue={($value: any) => {
									resetReason.value = $value;
								}}
								rows='3'
								placeholder={store.getTranslation('settings.budgets.reason_placeholder')}
							/>
						</View>
						<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
							{store.getTranslation('settings.budgets.reset_keeps_history')}
						</Text>
					</View>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								resetOpen.value = false;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton class='gap-2' variant='destructive' onClick={confirmReset}>
							<RotateCcw class='h-4 w-4' />
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.reset')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
			<ShadDialog
				open={createOpen.value}
				onUpdateOpen={($value: any) => {
					createOpen.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-[460px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('settings.budgets.create')}</Text>
						</ShadDialogTitle>
					</ShadDialogHeader>
					<View class='grid gap-4 py-2 md:grid-cols-2'>
						<View class='shrink block space-y-1.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.name')}</Text>
							</ShadLabel>
							<ShadInput
								modelValue={createForm.name}
								onUpdateModelValue={($value: any) => {
									createForm.name = $value;
								}}
								testID='budget-create-name'
							/>
						</View>
						<View class='shrink block space-y-1.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.amount')}</Text>
							</ShadLabel>
							<ShadInput
								modelValue={createForm.amount}
								onUpdateModelValue={($value: any) => {
									createForm.amount = $value;
								}}
								type='number'
								step='0.0001'
							/>
						</View>
						<View class='shrink block space-y-1.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.kind')}</Text>
							</ShadLabel>
							<ShadSelect
								modelValue={createForm.kind}
								onUpdateModelValue={($value: any) => {
									createForm.kind = $value;
								}}
							>
								<ShadSelectTrigger class='w-full'>
									<ShadSelectValue />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<ShadSelectItem value='pooled'>
										<Text>pooled</Text>
									</ShadSelectItem>
									<ShadSelectItem value='per_user'>
										<Text>per_user</Text>
									</ShadSelectItem>
								</ShadSelectContent>
							</ShadSelect>
						</View>
						<View class='shrink block space-y-1.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.budgets.interval')}</Text>
							</ShadLabel>
							<ShadSelect
								modelValue={createForm.interval}
								onUpdateModelValue={($value: any) => {
									createForm.interval = $value;
								}}
							>
								<ShadSelectTrigger class='w-full'>
									<ShadSelectValue />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<ShadSelectItem value='daily'>
										<Text>daily</Text>
									</ShadSelectItem>
									<ShadSelectItem value='weekly'>
										<Text>weekly</Text>
									</ShadSelectItem>
									<ShadSelectItem value='monthly'>
										<Text>monthly</Text>
									</ShadSelectItem>
									<ShadSelectItem value='total'>
										<Text>total</Text>
									</ShadSelectItem>
								</ShadSelectContent>
							</ShadSelect>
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
						<ShadButton disabled={creating.value || !createForm.name.trim() || !createForm.amount} testID='budget-create-submit' onClick={createBudget}>
							<If when={creating.value}>
								<Loader2 class='h-4 w-4 animate-spin' />
							</If>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.create')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</SettingsPage>
	);
}
