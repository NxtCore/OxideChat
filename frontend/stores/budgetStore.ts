import {defineStore} from 'pinia';
import {useMainStore} from './index';
import type {
	AnalyticsDayModelRow,
	AnalyticsRow,
	ApiKeyAnalyticsRow,
	Budget,
	BudgetPayload,
	BudgetResetEvent,
	BudgetResetPayload,
	EffectiveBudget,
	TeamBudgetOverview,
	UserBudgetOverview,
	UserBudgetStatus,
} from '~/types/budgets';
import type {PaginatedResponse} from '~/types/chat';

const PINNED_BUDGET_KEY = 'oxide-budget-pinned';
let userOverviewRequestSeq = 0;

function loadBudgetPinned(): boolean {
	if (typeof window === 'undefined') return false;
	try {
		return localStorage.getItem(PINNED_BUDGET_KEY) === 'true';
	} catch {
		return false;
	}
}

function usagePercentOf(budget: EffectiveBudget): number {
	const amount = Number(budget.amount);
	return amount > 0 ? Math.min(100, (Number(budget.spent) / amount) * 100) : 0;
}

function earliestTimestamp(budgets: EffectiveBudget[]): string | null {
	let earliest: string | null = null;
	let earliestMs = Infinity;
	for (const budget of budgets) {
		if (!budget.resets_at) continue;
		const ms = Date.parse(budget.resets_at);
		if (!Number.isFinite(ms)) continue;
		if (ms < earliestMs) {
			earliestMs = ms;
			earliest = budget.resets_at;
		}
	}
	return earliest;
}

export function formatBudgetResetTime(resetsAt: string | null | undefined, resetStrategy?: string | null): string {
	const store = useMainStore();
	if (resetsAt) {
		const ms = Date.parse(resetsAt);
		if (Number.isFinite(ms)) {
			const formatted = new Date(ms).toLocaleString(store.base?.language ?? 'en', {
				dateStyle: 'medium',
				timeStyle: 'short',
			});
			return store.getTranslation('settings.budgets.resets_at_label', {date: formatted});
		}
	}
	return store.getTranslation(resetStrategy === 'rolling' ? 'settings.budgets.rolling_window' : 'settings.budgets.no_reset');
}

export function formatBudgetDate(resetsAt: string | null | undefined): string | null {
	if (!resetsAt) return null;
	const ms = Date.parse(resetsAt);
	if (!Number.isFinite(ms)) return null;
	const store = useMainStore();
	return new Date(ms).toLocaleString(store.base?.language ?? 'en', {
		dateStyle: 'medium',
		timeStyle: 'short',
	});
}

export function budgetOnExceedLabel(mode: string): string {
	const store = useMainStore();
	const key = `settings.budgets.on_exceed_${mode}`;
	const translated = store.getTranslation(key);
	return translated === key ? mode : translated;
}

export function budgetIntervalLabel(interval: string): string {
	const store = useMainStore();
	const key = `settings.budgets.interval_${interval}`;
	const translated = store.getTranslation(key);
	return translated === key ? interval : translated;
}

export function budgetResetStrategyLabel(strategy: string): string {
	const store = useMainStore();
	const key = `settings.budgets.strategy_${strategy}`;
	const translated = store.getTranslation(key);
	return translated === key ? strategy : translated;
}

export const useBudgetStore = defineStore('budget', {
	state: () => ({
		myStatus: null as UserBudgetStatus | null,
		myStatusStale: false,
		pinned: loadBudgetPinned(),
		budgets: [] as Budget[],
		analytics: {
			byModel: [] as AnalyticsRow[],
			byUser: [] as AnalyticsRow[],
			byTeam: [] as AnalyticsRow[],
			byApiKey: [] as ApiKeyAnalyticsRow[],
			byDay: [] as AnalyticsRow[],
			byDayModel: [] as AnalyticsDayModelRow[],
		},
		myAnalytics: {
			byModel: [] as AnalyticsRow[],
			byDay: [] as AnalyticsRow[],
			byDayModel: [] as AnalyticsDayModelRow[],
		},
		userAnalytics: {
			byModel: [] as AnalyticsRow[],
			byDay: [] as AnalyticsRow[],
			byDayModel: [] as AnalyticsDayModelRow[],
		},
		userOverview: [] as UserBudgetOverview[],
		userOverviewHasMore: false,
		userOverviewPage: 1,
		userOverviewSearch: '',
		teamOverview: [] as TeamBudgetOverview[],
		resetHistory: [] as BudgetResetEvent[],
		loading: false,
	}),
	getters: {
		lowestRemaining(state): number | null {
			if (!state.myStatus?.budgets.length) return null;
			return Math.min(...state.myStatus.budgets.map(budget => Number(budget.remaining)));
		},
		highestUsagePercent(state): number {
			if (!state.myStatus?.budgets.length) return 0;
			return Math.max(...state.myStatus.budgets.map(usagePercentOf));
		},
		exhaustedBudgets(state): EffectiveBudget[] {
			return state.myStatus?.budgets.filter(budget => budget.exhausted) ?? [];
		},
		blockingExhaustedBudgets(state): EffectiveBudget[] {
			return state.myStatus?.budgets.filter(budget => budget.exhausted && budget.on_exceed === 'block') ?? [];
		},
		nearLimitBudgets(state): EffectiveBudget[] {
			return state.myStatus?.budgets.filter(budget => !budget.exhausted && usagePercentOf(budget) >= 90) ?? [];
		},
		earliestResetAt(state): string | null {
			const budgets = state.myStatus?.budgets ?? [];
			return earliestTimestamp(budgets);
		},
		earliestBlockingResetAt(state): string | null {
			const blocking = state.myStatus?.budgets.filter(budget => budget.exhausted && budget.on_exceed === 'block') ?? [];
			if (blocking.length > 0) return earliestTimestamp(blocking);
			const exhausted = state.myStatus?.budgets.filter(budget => budget.exhausted) ?? [];
			if (exhausted.length > 0) return earliestTimestamp(exhausted);
			return earliestTimestamp(state.myStatus?.budgets ?? []);
		},
		blockedReasonText(): string {
			const store = useMainStore();
			const formatted = formatBudgetDate(this.earliestBlockingResetAt);
			if (formatted) return store.getTranslation('settings.budgets.reached_resets_at', {date: formatted});
			return store.getTranslation('settings.budgets.reached_no_reset');
		},
	},
	actions: {
		togglePinned() {
			this.pinned = !this.pinned;
			try {
				localStorage.setItem(PINNED_BUDGET_KEY, String(this.pinned));
			} catch {}
		},
		async fetchMyBudget() {
			const {$customFetch} = useNuxtApp();
			this.myStatus = await $customFetch<UserBudgetStatus>('/api/v1/me/budget');
			this.myStatusStale = false;
			return this.myStatus;
		},
		async ensureMyBudget() {
			if (!this.myStatus || this.myStatusStale) await inflight('my-budget', () => this.fetchMyBudget());
		},
		async fetchBudgets() {
			const {$customFetch} = useNuxtApp();
			const response = await $customFetch<PaginatedResponse<Budget>>('/api/v1/admin/budgets?size=100');
			this.budgets = response?.items ?? [];
			return this.budgets;
		},
		async createBudget(payload: BudgetPayload) {
			const {$customFetch} = useNuxtApp();
			const budget = await $customFetch<Budget>('/api/v1/admin/budgets', {method: 'POST', body: payload});
			await this.fetchBudgets();
			return budget;
		},
		async updateBudget(id: string, payload: Partial<BudgetPayload>) {
			const {$customFetch} = useNuxtApp();
			const budget = await $customFetch<Budget>(`/api/v1/admin/budgets/${id}`, {method: 'PATCH', body: payload});
			await this.fetchBudgets();
			return budget;
		},
		async deleteBudget(id: string) {
			const {$customFetch} = useNuxtApp();
			await $customFetch(`/api/v1/admin/budgets/${id}`, {method: 'DELETE'});
			await this.fetchBudgets();
		},
		async fetchUserOverview(opts: {page?: number; size?: number; search?: string} = {}) {
			const {$customFetch} = useNuxtApp();
			const requestId = ++userOverviewRequestSeq;
			const page = opts.page ?? this.userOverviewPage ?? 1;
			const size = opts.size ?? 25;
			const search = opts.search !== undefined ? opts.search : this.userOverviewSearch;
			const params: Record<string, string | number> = {page, size};
			if (search.trim()) params.search = search.trim();
			const response = await $customFetch<PaginatedResponse<UserBudgetOverview>>('/api/v1/admin/budgets/overview/users', {params});
			if (requestId !== userOverviewRequestSeq) return this.userOverview;
			this.userOverview = response?.items ?? [];
			this.userOverviewHasMore = Boolean(response?.has_more);
			this.userOverviewPage = page;
			this.userOverviewSearch = search;
			return this.userOverview;
		},
		async fetchTeamOverview() {
			const {$customFetch} = useNuxtApp();
			this.teamOverview = await $customFetch<TeamBudgetOverview[]>('/api/v1/admin/budgets/overview/teams');
			return this.teamOverview;
		},
		async fetchResetHistory() {
			const {$customFetch} = useNuxtApp();
			this.resetHistory = await $customFetch<BudgetResetEvent[]>('/api/v1/admin/budgets/resets');
			return this.resetHistory;
		},
		async resetBudget(payload: BudgetResetPayload) {
			const {$customFetch} = useNuxtApp();
			const reset = await $customFetch<BudgetResetEvent>('/api/v1/admin/budgets/resets', {method: 'POST', body: payload});
			await Promise.all([this.fetchUserOverview(), this.fetchTeamOverview(), this.fetchResetHistory()]);
			return reset;
		},
		async fetchAllAnalytics(params: {from?: string; to?: string} = {}) {
			const {$customFetch} = useNuxtApp();
			const [byModel, byUser, byTeam, byApiKey, byDay, byDayModel] = await Promise.all([
				$customFetch<AnalyticsRow[]>('/api/v1/admin/analytics', {params: {...params, group_by: 'model'}}),
				$customFetch<AnalyticsRow[]>('/api/v1/admin/analytics', {params: {...params, group_by: 'user'}}),
				$customFetch<AnalyticsRow[]>('/api/v1/admin/analytics', {params: {...params, group_by: 'team'}}),
				$customFetch<ApiKeyAnalyticsRow[]>('/api/v1/admin/analytics', {params: {...params, group_by: 'api_key'}}),
				$customFetch<AnalyticsRow[]>('/api/v1/admin/analytics', {params: {...params, group_by: 'day'}}),
				$customFetch<AnalyticsDayModelRow[]>('/api/v1/admin/analytics', {params: {...params, group_by: 'day_model'}}),
			]);
			this.analytics.byModel = byModel ?? [];
			this.analytics.byUser = byUser ?? [];
			this.analytics.byTeam = byTeam ?? [];
			this.analytics.byApiKey = byApiKey ?? [];
			this.analytics.byDay = byDay ?? [];
			this.analytics.byDayModel = byDayModel ?? [];
		},
		async fetchUserAnalytics(userId: string, params: {from?: string; to?: string} = {}) {
			const {$customFetch} = useNuxtApp();
			const [byModel, byDay, byDayModel] = await Promise.all([
				$customFetch<AnalyticsRow[]>('/api/v1/admin/analytics', {params: {...params, group_by: 'model', user_id: userId}}),
				$customFetch<AnalyticsRow[]>('/api/v1/admin/analytics', {params: {...params, group_by: 'day', user_id: userId}}),
				$customFetch<AnalyticsDayModelRow[]>('/api/v1/admin/analytics', {params: {...params, group_by: 'day_model', user_id: userId}}),
			]);
			this.userAnalytics.byModel = byModel ?? [];
			this.userAnalytics.byDay = byDay ?? [];
			this.userAnalytics.byDayModel = byDayModel ?? [];
		},
		async fetchMyAnalytics(params: {from?: string; to?: string} = {}) {
			const {$customFetch} = useNuxtApp();
			const [byModel, byDay, byDayModel] = await Promise.all([
				$customFetch<AnalyticsRow[]>('/api/v1/me/analytics', {params: {...params, group_by: 'model'}}),
				$customFetch<AnalyticsRow[]>('/api/v1/me/analytics', {params: {...params, group_by: 'day'}}),
				$customFetch<AnalyticsDayModelRow[]>('/api/v1/me/analytics', {params: {...params, group_by: 'day_model'}}),
			]);
			this.myAnalytics.byModel = byModel ?? [];
			this.myAnalytics.byDay = byDay ?? [];
			this.myAnalytics.byDayModel = byDayModel ?? [];
		},
	},
});
