import {inflight} from '../../frontend/utils/inflight';
import {useNuxtApp} from '../lib/nuxt';
import {defineStore} from '../lib/pinia';
import type {GuardRuleListItem} from '../../frontend/types/generated/GuardRuleListItem';
import type {GuardRule} from '../../frontend/types/generated/GuardRule';
import type {GuardRuleInput} from '../../frontend/types/generated/GuardRuleInput';

const rulesPath = '/api/v1/admin/guard/rules';

export const useGuardStore = defineStore('guard', {
	state: () => ({
		rules: [] as GuardRuleListItem[],
		loaded: false,
		stale: false,
		loadedAt: 0,
	}),

	actions: {
		async ensureRules() {
			if (this.loaded && !this.stale && Date.now() - this.loadedAt < 60_000) return;
			await inflight('guard-rules', async () => {
				this.stale = false;
				try {
					this.rules = await useNuxtApp().$customFetch<GuardRuleListItem[]>(rulesPath);
					this.loaded = true;
					this.loadedAt = Date.now();
				} catch (e) {
					this.stale = true;
					throw e;
				}
			});
		},

		createRule(body: GuardRuleInput) {
			return useNuxtApp().$customFetch<GuardRule>(rulesPath, {method: 'POST', body});
		},

		updateRule(id: string, body: GuardRuleInput) {
			return useNuxtApp().$customFetch<GuardRule>(`${rulesPath}/${id}`, {method: 'PUT', body});
		},

		deleteRule(id: string) {
			return useNuxtApp().$customFetch(`${rulesPath}/${id}`, {method: 'DELETE'});
		},
	},
});
