import {keyStatus} from '../utils/developer';
import {useNuxtApp} from '../lib/nuxt';
import {errorMessage} from '../utils/format';
import {inflight, sessionEpoch} from '../../legacy/utils/inflight';
import {defineStore} from '../lib/pinia';
import type {
	CreateKeyPayload,
	DeveloperKey,
	DeveloperKeyBudget,
	DeveloperKeyRotation,
	DeveloperKeyRule,
	DeveloperKeyWithToken,
	DeveloperManagedTeam,
	DeveloperModel,
	DeveloperRequestLog,
	DeveloperTeam,
	DeveloperTeamKey,
	DeveloperTeamKeys,
	RequestLogFilters,
	SetKeyBudgetPayload,
} from '../../legacy/types/developer';
import type {PaginatedResponse} from '../../legacy/types/chat';

export const useDeveloperStore = defineStore('developer', {
	state: () => ({
		teams: [] as DeveloperTeam[],
		models: [] as DeveloperModel[],
		modelsLoaded: false,
		keys: [] as DeveloperKey[],
		managedTeams: [] as DeveloperManagedTeam[],
		teamKeys: [] as DeveloperTeamKey[],
		loading: false,
		loaded: false,
		error: null as string | null,
	}),
	getters: {
		activeKeys(state): DeveloperKey[] {
			return state.keys.filter(key => keyStatus(key) === 'active');
		},
		teamById:
			state =>
			(id: string): DeveloperTeam | undefined =>
				state.teams.find(team => team.id === id),
	},
	actions: {
		async load() {
			const myEpoch = sessionEpoch();
			const {$customFetch} = useNuxtApp();
			this.loading = true;
			this.error = null;
			try {
				const [teams, keys, teamKeys] = await Promise.all([
					$customFetch<DeveloperTeam[]>('/api/v1/developer/teams'),
					$customFetch<DeveloperKey[]>('/api/v1/developer/keys'),
					$customFetch<DeveloperTeamKeys>('/api/v1/developer/team-keys'),
				]);
				if (myEpoch !== sessionEpoch()) return;
				this.teams = teams ?? [];
				this.keys = keys ?? [];
				this.managedTeams = teamKeys?.teams ?? [];
				this.teamKeys = teamKeys?.keys ?? [];
				this.loaded = true;
			} catch (e: any) {
				if (myEpoch !== sessionEpoch()) return;
				this.error = errorMessage(e, '');
				throw e;
			} finally {
				if (myEpoch === sessionEpoch()) this.loading = false;
			}
		},
		async ensureLoaded() {
			if (!this.loaded) await inflight('developer', () => this.load());
		},
		async ensureModels() {
			if (!this.modelsLoaded) await inflight('developer-models', () => this.loadModels());
		},
		async loadModels() {
			const myEpoch = sessionEpoch();
			const {$customFetch} = useNuxtApp();
			this.error = null;
			try {
				const models = (await $customFetch<DeveloperModel[]>('/api/v1/developer/models')) ?? [];
				if (myEpoch !== sessionEpoch()) return;
				this.models = models;
				this.modelsLoaded = true;
			} catch (e: any) {
				if (myEpoch !== sessionEpoch()) return;
				this.error = errorMessage(e, '');
				throw e;
			}
		},
		replaceKey(key: DeveloperKey) {
			const index = this.keys.findIndex(existing => existing.id === key.id);
			if (index !== -1) this.keys[index] = key;
			const teamIndex = this.teamKeys.findIndex(existing => existing.id === key.id);
			if (teamIndex !== -1) this.teamKeys[teamIndex] = {...this.teamKeys[teamIndex], ...key};
		},
		addKey(key: DeveloperKey) {
			if (!key.service_account) {
				this.keys.unshift(key);
				return;
			}
			const team = this.managedTeams.find(managed => managed.id === key.team_id);
			this.teamKeys.unshift({...key, team_name: team?.name ?? '', owner_username: null});
		},
		async createKey(payload: CreateKeyPayload): Promise<DeveloperKeyWithToken> {
			const {$customFetch} = useNuxtApp();
			const created = await $customFetch<DeveloperKeyWithToken>('/api/v1/developer/keys', {method: 'POST', body: payload});
			const {token: _, ...key} = created;
			this.addKey(key);
			return created;
		},
		async updateKey(id: string, patch: Record<string, unknown>) {
			const {$customFetch} = useNuxtApp();
			const key = await $customFetch<DeveloperKey>(`/api/v1/developer/keys/${id}`, {method: 'PATCH', body: patch});
			this.replaceKey(key);
			return key;
		},
		async revokeKey(id: string) {
			const {$customFetch} = useNuxtApp();
			const key = await $customFetch<DeveloperKey>(`/api/v1/developer/keys/${id}/revoke`, {method: 'POST'});
			this.replaceKey(key);
			return key;
		},
		async rotateKey(id: string, overlapSeconds: number): Promise<DeveloperKeyRotation> {
			const {$customFetch} = useNuxtApp();
			const rotation = await $customFetch<DeveloperKeyRotation>(`/api/v1/developer/keys/${id}/rotate`, {method: 'POST', body: {overlap_seconds: overlapSeconds}});
			const {token: _, ...key} = rotation.key;
			this.replaceKey(rotation.previous);
			this.addKey(key);
			return rotation;
		},
		async getLimits(id: string): Promise<DeveloperKeyRule[]> {
			const {$customFetch} = useNuxtApp();
			return (await $customFetch<DeveloperKeyRule[]>(`/api/v1/developer/keys/${id}/limits`)) ?? [];
		},
		async setLimits(id: string, rules: DeveloperKeyRule[]): Promise<DeveloperKeyRule[]> {
			const {$customFetch} = useNuxtApp();
			const body = {
				rules: rules.map(({route_class, metric, capacity, refill_period_seconds}) => ({route_class, metric, capacity, refill_period_seconds})),
			};
			return (await $customFetch<DeveloperKeyRule[]>(`/api/v1/developer/keys/${id}/limits`, {method: 'PUT', body})) ?? [];
		},
		async getBudget(id: string): Promise<DeveloperKeyBudget | null> {
			const {$customFetch} = useNuxtApp();
			return (await $customFetch<DeveloperKeyBudget | null>(`/api/v1/developer/keys/${id}/budget`)) ?? null;
		},
		async setBudget(id: string, payload: SetKeyBudgetPayload): Promise<DeveloperKeyBudget | null> {
			const {$customFetch} = useNuxtApp();
			return (await $customFetch<DeveloperKeyBudget | null>(`/api/v1/developer/keys/${id}/budget`, {method: 'PUT', body: payload})) ?? null;
		},
		async clearBudget(id: string) {
			const {$customFetch} = useNuxtApp();
			await $customFetch(`/api/v1/developer/keys/${id}/budget`, {method: 'DELETE'});
		},
		async loadRequestLogs(filters: RequestLogFilters, page = 1, size = 50): Promise<PaginatedResponse<DeveloperRequestLog>> {
			const {$customFetch} = useNuxtApp();
			const params = Object.fromEntries(Object.entries({...filters, page, size}).filter(([, value]) => value !== null && value !== undefined && value !== ''));
			return (await $customFetch<PaginatedResponse<DeveloperRequestLog>>('/api/v1/developer/request-logs', {params})) ?? {has_more: false, items: []};
		},
		async exportRequestLogs(filters: RequestLogFilters): Promise<DeveloperRequestLog[]> {
			const {$customFetch} = useNuxtApp();
			const params = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== null && value !== undefined && value !== ''));
			return (await $customFetch<DeveloperRequestLog[]>('/api/v1/developer/request-logs/export', {params})) ?? [];
		},
		async getRequestLogRetention(): Promise<number> {
			const {$customFetch} = useNuxtApp();
			const response = await $customFetch<{retention_days: number}>('/api/v1/developer/request-logs/retention');
			return response?.retention_days ?? 30;
		},
		async setRequestLogRetention(days: number): Promise<number> {
			const {$customFetch} = useNuxtApp();
			const response = await $customFetch<{retention_days: number}>('/api/v1/developer/request-logs/retention', {
				method: 'PUT',
				body: {retention_days: days},
			});
			return response?.retention_days ?? days;
		},
	},
});
