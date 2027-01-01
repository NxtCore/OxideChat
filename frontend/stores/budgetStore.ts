import {window} from '../lib/browser';
import {useNuxtApp} from '../lib/nuxt';
import {nextBudgetReset} from '../../legacy/utils/budgets';
import {inflight, sessionEpoch} from '../../legacy/utils/inflight';
import {defineStore} from '../lib/pinia';
import {useMainStore} from './';
import {baseModelId} from '../../legacy/utils/presets';
import {budgetUsagePercent, decidingBlockingBudget} from '../../legacy/utils/budgets';
import type {ModelList, PaginatedResponse} from '../../legacy/types/chat';
import type {ComposerModel} from '../../legacy/types/presets';
import type {
	AnalyticsDayModelRow,
	AnalyticsRow,
	ApiKeyAnalyticsRow,
	ManagedBudget,
	BudgetPayload,
	BudgetResetEvent,
	BudgetResetPayload,
	TeamBudgetOverview,
	UserBudgetOverview,
	UserBudgetStatus,
} from '../../legacy/types/budgets';

const PINNED_BUDGET_KEY = 'oxide-budget-pinned';
const RESET_CHECK_MS = 60_000;
let userOverviewRequestSeq = 0;

export function clearBudgetStoreCaches() {
	userOverviewRequestSeq++;
}

function loadBudgetPinned(): boolean {
	if (typeof window === 'undefined') return false;
	try {
		return localStorage.getItem(PINNED_BUDGET_KEY) === 'true';
	} catch {
		return false;
	}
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

function budgetLabel(prefix: string, value: string): string {
	const store = useMainStore();
	const key = `settings.budgets.${prefix}_${value}`;
	const translated = store.getTranslation(key);
	return translated === key ? value : translated;
}

export function budgetOnExceedLabel(mode: string): string {
	return budgetLabel('on_exceed', mode);
}

export function budgetIntervalLabel(interval: string): string {
	return budgetLabel('interval', interval);
}

export function budgetResetStrategyLabel(strategy: string): string {
	return budgetLabel('strategy', strategy);
}

export const useBudgetStore = defineStore('budget', {
	state: () => ({
		myStatus: null as UserBudgetStatus | null,
		myStatusStale: false,
		pinned: loadBudgetPinned(),
		budgets: [] as ManagedBudget[],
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
			return Math.max(...state.myStatus.budgets.map(budget => budgetUsagePercent(budget.spent, budget.amount)));
		},
		isModelBlocked:
			state =>
			(model: ComposerModel | ModelList | null | undefined): boolean => {
				if (!model) return false;
				if (state.myStatus) return state.myStatus.blocked_model_ids.includes(baseModelId(model));
				return model.budget_blocked;
			},
		blockedReasonText(): string {
			const store = useMainStore();
			const deciding = decidingBlockingBudget(this.myStatus?.budgets ?? []);
			const reset = formatBudgetResetTime(deciding?.resets_at, deciding?.budget.reset_strategy);
			return store.getTranslation('settings.budgets.reached_reset', {reset});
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
			const myEpoch = sessionEpoch();
			const {$customFetch} = useNuxtApp();
			const status = await $customFetch<UserBudgetStatus>('/api/v1/me/budget');
			if (myEpoch !== sessionEpoch()) return this.myStatus;
			this.myStatus = status;
			this.myStatusStale = false;
			this.watchNextReset();
			return this.myStatus;
		},
		watchNextReset() {
			const status = this.myStatus;
			const next = nextBudgetReset(status?.budgets ?? []);
			if (next === null) return;
			const wait = next - Date.now() + 1000;
			setTimeout(
				() => {
					if (this.myStatus !== status) return;
					if (Date.now() < next) this.watchNextReset();
					else this.fetchMyBudget().catch(() => this.watchNextReset());
				},
				wait > 0 ? Math.min(wait, RESET_CHECK_MS) : RESET_CHECK_MS
			);
		},
		async ensureMyBudget() {
			if (!this.myStatus || this.myStatusStale) await inflight('my-budget', () => this.fetchMyBudget());
		},
		async fetchBudgets() {
			const {$customFetch} = useNuxtApp();
			const response = await $customFetch<PaginatedResponse<ManagedBudget>>('/api/v1/admin/budgets?size=100');
			this.budgets = response?.items ?? [];
			return this.budgets;
		},
		async createBudget(payload: BudgetPayload) {
			const {$customFetch} = useNuxtApp();
			const budget = await $customFetch<ManagedBudget>('/api/v1/admin/budgets', {method: 'POST', body: payload});
			await this.fetchBudgets();
			return budget;
		},
		async updateBudget(id: string, payload: Partial<BudgetPayload>) {
			const {$customFetch} = useNuxtApp();
			const budget = await $customFetch<ManagedBudget>(`/api/v1/admin/budgets/${id}`, {method: 'PATCH', body: payload});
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
			return await $customFetch<BudgetResetEvent>('/api/v1/admin/budgets/resets', {method: 'POST', body: payload});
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
