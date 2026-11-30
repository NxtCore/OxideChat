import {defineStore} from 'pinia';
import type {GuardRuleListItem} from '~/types/generated/GuardRuleListItem';
import type {GuardRule} from '~/types/generated/GuardRule';
import type {GuardRuleInput} from '~/types/generated/GuardRuleInput';

const rulesPath = '/api/v1/admin/guard/rules';

export const useGuardStore = defineStore('guard', {
	state: () => ({
		rules: [] as GuardRuleListItem[],
		loaded: false,
		stale: false,
	}),

	actions: {
		async ensureRules() {
			if (this.loaded && !this.stale) return;
			await inflight('guard-rules', async () => {
				this.rules = await useNuxtApp().$customFetch<GuardRuleListItem[]>(rulesPath);
				this.loaded = true;
				this.stale = false;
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
