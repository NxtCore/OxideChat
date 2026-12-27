import {View, Text, Scroll} from 'nsh';
import {each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import SettingsPageHeader from './PageHeader';
import SettingsAnalyticsDateFilter from './AnalyticsDateFilter';
import SettingsAnalyticsOverviewTab from './analytics/OverviewTab';
import SettingsAnalyticsTrendsTab from './analytics/TrendsTab';
import SettingsAnalyticsExploreTab from './analytics/ExploreTab';
import {
	ShadPopover,
	ShadPopoverTrigger,
	ShadButton,
	ShadPopoverContent,
	ShadInput,
	ShadSkeleton,
	ShadProgressBar,
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
} from '../../ui';
import {ChevronsUpDown, Check} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {budgetIntervalLabel, budgetOnExceedLabel, budgetResetStrategyLabel, formatBudgetResetTime, useBudgetStore} from '../../stores/budgetStore';
import type {EffectiveBudget} from '../../../frontend/types/budgets';
import {ref, computed, watch, onMounted} from '../../lib/vue';
import {dayRange, stackedModelSeries} from '../../utils/analytics';
import {adminUsers} from '../../composables/api/users';
import {formatMoney} from '../../utils/format';
import {budgetUsagePercent} from '../../../frontend/utils/budgets';
import type {ComponentProps} from '../../lib/vue';

interface UserEntry {
	id: string;
	label: string;
}

export default function SettingsAnalyticsDashboard(
	props: {
		isAdmin: boolean;
		userId?: string;
	} & ComponentProps
) {
	const store = useMainStore();
	const budgetStore = useBudgetStore();
	const loading = ref(false);
	const from = ref('');
	const to = ref('');
	const selectedUserId = ref<string | null>(props.userId ?? null);
	const userList = ref<UserEntry[]>([]);
	const userPickerOpen = ref(false);
	const userSearch = ref('');
	const activeTab = ref('overview');

	const filteredUserList = computed(() => {
		const q = userSearch.value.trim().toLowerCase();
		return q ? userList.value.filter(u => u.label.toLowerCase().includes(q)) : userList.value;
	});

	const title = computed(() => {
		if (props.isAdmin && selectedUserId.value) {
			const user = userList.value.find(u => u.id === selectedUserId.value);
			return user?.label ?? store.getTranslation('settings.tabs.analytics');
		}
		return props.isAdmin ? store.getTranslation('settings.tabs.analytics') : store.getTranslation('settings.analytics.my_usage');
	});

	const description = computed(() => store.getTranslation('settings.analytics.description'));

	const tabs = [
		{id: 'overview', i18n: 'settings.analytics.tab_overview'},
		{id: 'trends', i18n: 'settings.analytics.tab_trends'},
		{id: 'explore', i18n: 'settings.analytics.tab_explore'},
	];

	function onDateChange(range: {from: string; to: string; label: string}) {
		from.value = range.from;
		to.value = range.to;
		load();
	}

	const analytics = computed(() => {
		if (!props.isAdmin) return budgetStore.myAnalytics;
		return selectedUserId.value ? budgetStore.userAnalytics : budgetStore.analytics;
	});
	const allUsers = computed(() => props.isAdmin && !selectedUserId.value);
	const byUser = computed(() => {
		if (!allUsers.value) return [];
		return budgetStore.analytics.byUser.map(row => (row.id === null ? {...row, label: store.getTranslation('settings.analytics.service_accounts')} : row));
	});
	const byApiKey = computed(() => (allUsers.value ? budgetStore.analytics.byApiKey : []));

	const totalCost = computed(() => analytics.value.byModel.reduce((s, r) => s + Number(r.cost_total), 0));
	const myBudgets = computed<EffectiveBudget[]>(() => (props.isAdmin ? [] : (budgetStore.myStatus?.budgets ?? [])));

	const days = computed(() => dayRange(from.value, to.value));
	const stacked = computed(() => stackedModelSeries(analytics.value.byModel, analytics.value.byDayModel, days.value));
	const byDay = computed(() => {
		if (!analytics.value.byDay.length) return [];
		const rows = new Map(analytics.value.byDay.map(row => [row.label, row]));
		return days.value.map(
			day =>
				rows.get(day) ?? {
					id: null,
					label: day,
					provider: null,
					model_key: null,
					icon: null,
					input_tokens: 0,
					output_tokens: 0,
					reasoning_tokens: 0,
					cost_total: '0',
					request_count: 0,
				}
		);
	});

	const dayCount = computed(() => {
		if (!from.value || !to.value) return 30;
		const d = (new Date(to.value).getTime() - new Date(from.value).getTime()) / 86_400_000;
		return Math.max(1, Math.round(d));
	});

	async function loadUsers() {
		const res = await adminUsers({size: 100});
		userList.value = (res?.items ?? []).map(u => ({id: u.id, label: u.username || u.email}));
	}

	async function load() {
		loading.value = true;
		try {
			const params = {
				from: from.value ? `${from.value}T00:00:00Z` : undefined,
				to: to.value ? `${to.value}T23:59:59Z` : undefined,
			};
			if (props.isAdmin && selectedUserId.value) {
				await budgetStore.fetchUserAnalytics(selectedUserId.value, params);
			} else if (props.isAdmin) {
				await budgetStore.fetchAllAnalytics(params);
			} else {
				await budgetStore.fetchMyAnalytics(params);
			}
		} catch {
			store.toast(store.getTranslation('common.error'), {type: 'error'});
		} finally {
			loading.value = false;
		}
	}

	watch(
		() => props.userId,
		v => {
			selectedUserId.value = v ?? null;
		}
	);

	watch(selectedUserId, () => {
		load();
	});

	onMounted(() => {
		if (props.isAdmin) loadUsers();
		else budgetStore.ensureMyBudget().catch(() => {});
	});

	return (
		<View class='shrink min-w-auto block w-full'>
			<SettingsPageHeader
				title={title.value}
				description={description.value}
				actionsSlot={() => (
					<>
						<If when={props.isAdmin}>
							<ShadPopover
								open={userPickerOpen.value}
								onUpdateOpen={($value: any) => {
									userPickerOpen.value = $value;
								}}
							>
								<ShadPopoverTrigger asChild>
									<ShadButton
										class='w-full justify-between font-normal sm:w-48'
										variant='outline'
										onClick={() => {
											userPickerOpen.value = true;
										}}
									>
										<Text class={cx('shrink min-w-auto', selectedUserId.value ? 'text-foreground' : 'text-muted-foreground')}>
											{selectedUserId.value
												? (userList.value.find(u => u.id === selectedUserId.value)?.label ?? selectedUserId.value)
												: store.getTranslation('settings.analytics.all_users')}
										</Text>
										<ChevronsUpDown class='ml-2 h-4 w-4 shrink-0 text-muted-foreground' />
									</ShadButton>
								</ShadPopoverTrigger>
								<ShadPopoverContent class='w-56 p-2' align='start'>
									<ShadInput
										class='mb-2 h-8 text-sm'
										modelValue={userSearch.value}
										onUpdateModelValue={($value: any) => {
											userSearch.value = $value;
										}}
										placeholder={store.getTranslation('settings.admin_users.search')}
									/>
									<Scroll keyboardShouldPersistTaps='handled' class='max-h-52' contentClass='block space-y-0.5'>
										<HtmlButton
											class={cx(
												'w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent text-left',
												!selectedUserId.value ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
											)}
											type='button'
											onClick={() => {
												selectedUserId.value = null;
												userPickerOpen.value = false;
												userSearch.value = '';
											}}
										>
											<If when={!selectedUserId.value} else={<View class='block h-3.5 w-3.5 shrink-0' />}>
												<Check class='h-3.5 w-3.5 shrink-0' />
											</If>
											<Text class='shrink min-w-auto'>{store.getTranslation('settings.analytics.all_users')}</Text>
										</HtmlButton>
										<Each of={each(filteredUserList.value)} key={u => u.id}>
											{u => (
												<HtmlButton
													class={cx(
														'w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent text-left',
														selectedUserId.value === u().id ? 'bg-accent text-accent-foreground' : 'text-foreground'
													)}
													type='button'
													onClick={() => {
														selectedUserId.value = u().id;
														userPickerOpen.value = false;
														userSearch.value = '';
													}}
												>
													<If when={selectedUserId.value === u().id} else={<View class='block h-3.5 w-3.5 shrink-0' />}>
														<Check class='h-3.5 w-3.5 shrink-0' />
													</If>
													<Text class='shrink truncate'>{u().label}</Text>
												</HtmlButton>
											)}
										</Each>
										<If when={filteredUserList.value.length === 0}>
											<Text class='px-2 py-4 text-center text-xs text-muted-foreground' web={{element: 'p'}}>
												{store.getTranslation('settings.admin_users.no_users')}
											</Text>
										</If>
									</Scroll>
								</ShadPopoverContent>
							</ShadPopover>
						</If>
						<SettingsAnalyticsDateFilter onChange={onDateChange} />
					</>
				)}
			/>
			<If
				when={loading.value}
				else={
					<>
						<If when={!props.isAdmin && myBudgets.value.length > 0}>
							<View class='block mb-6 space-y-3' testID='usage-active-budgets' web={{element: 'section'}}>
								<View class='block'>
									<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={2}>
										{store.getTranslation('settings.budgets.active_budgets')}
									</Text>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.budgets.active_budgets_description')}
									</Text>
								</View>
								<View class='grid gap-4 sm:grid-cols-2 lg:grid-cols-3'>
									<Each of={each(myBudgets.value)} key={item => item.assignment_id}>
										{item => (
											<View class='shrink flex flex-col gap-3 rounded-lg border border-border bg-card p-4' testID='usage-budget-card'>
												<View class='shrink flex items-start justify-between gap-2'>
													<View class='shrink block min-w-0'>
														<Text class='truncate text-sm font-medium text-foreground' web={{element: 'p'}}>
															{item().budget.name}
														</Text>
														<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
															{budgetIntervalLabel(item().budget.interval)}
															{' · '}
															{budgetResetStrategyLabel(item().budget.reset_strategy)}
														</Text>
													</View>
													<Text
														class={cx(
															'min-w-auto shrink-0 rounded-full px-2 py-0.5 text-xs font-medium',
															item().on_exceed === 'block' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground'
														)}
													>
														{budgetOnExceedLabel(item().on_exceed)}
													</Text>
												</View>
												<View class='shrink block space-y-1.5'>
													<View class='flex items-baseline justify-between gap-2 text-xs tabular-nums'>
														<Text class='shrink min-w-auto font-medium text-foreground'>
															{store.getTranslation('settings.budgets.spent_of', {
																spent: formatMoney(item().spent),
																amount: formatMoney(item().amount),
															})}
														</Text>
														<Text
															class={cx(
																'shrink min-w-auto',
																item().exhausted || Number(item().remaining) <= 0
																	? 'font-medium text-destructive'
																	: 'text-muted-foreground'
															)}
														>
															{store.getTranslation('sidebar.budget.remaining', {amount: formatMoney(item().remaining)})}
														</Text>
													</View>
													<ShadProgressBar
														class='h-2'
														value={budgetUsagePercent(item().spent, item().amount)}
														label={item().budget.name}
														valueText={`${budgetUsagePercent(item().spent, item().amount)}%`}
														barClass={
															budgetUsagePercent(item().spent, item().amount) >= 90 || item().exhausted ? 'bg-destructive' : 'bg-primary'
														}
													/>
												</View>
												<Text class='shrink text-xs text-muted-foreground' testID='usage-budget-reset' web={{element: 'p'}}>
													{formatBudgetResetTime(item().resets_at, item().budget.reset_strategy)}
												</Text>
											</View>
										)}
									</Each>
								</View>
							</View>
						</If>
						<ShadTabs
							class='mb-6'
							modelValue={activeTab.value}
							onUpdateModelValue={($value: any) => {
								activeTab.value = $value;
							}}
						>
							<ShadTabsList>
								<Each of={each(tabs)} key={tab => tab.id}>
									{tab => (
										<ShadTabsTrigger value={tab().id}>
											<Text class='shrink min-w-auto'>{store.getTranslation(tab().i18n)}</Text>
										</ShadTabsTrigger>
									)}
								</Each>
							</ShadTabsList>
						</ShadTabs>
						<If
							when={activeTab.value === 'overview'}
							else={
								<If
									when={activeTab.value === 'trends'}
									else={
										<SettingsAnalyticsExploreTab
											byModel={analytics.value.byModel}
											byDayModel={analytics.value.byDayModel}
											byUser={byUser.value}
											days={days.value}
										/>
									}
								>
									<SettingsAnalyticsTrendsTab
										isAdmin={props.isAdmin}
										byModel={analytics.value.byModel}
										byDayModel={analytics.value.byDayModel}
										byUser={byUser.value}
										byApiKey={byApiKey.value}
										stacked={stacked.value}
										totalCost={totalCost.value}
									/>
								</If>
							}
						>
							<SettingsAnalyticsOverviewTab
								isAdmin={props.isAdmin}
								byModel={analytics.value.byModel}
								byDay={byDay.value}
								byUser={byUser.value}
								byApiKey={byApiKey.value}
								stacked={stacked.value}
								totalCost={totalCost.value}
								dayCount={dayCount.value}
							/>
						</If>
					</>
				}
			>
				<View class='block space-y-6'>
					<ShadSkeleton class='h-9 w-72 rounded-lg' />
					<View class='grid gap-4 sm:grid-cols-2 lg:grid-cols-4'>
						<Each of={each(4)} key={n => n}>
							{n => <ShadSkeleton class='h-24 w-full rounded-lg' />}
						</Each>
					</View>
					<ShadSkeleton class='h-80 w-full rounded-lg' />
				</View>
			</If>
		</View>
	);
}
