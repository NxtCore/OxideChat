import {defineStore} from 'pinia';
import type {ProviderStatus, ProviderStatusResponse} from '~/types/providers';

const FRESH_MS = 5 * 60 * 1000;

export const useProviderStatusStore = defineStore('providerStatus', {
	state: () => ({
		statuses: {} as Record<string, ProviderStatus>,
		loadedAt: 0,
		dismissed: {} as Record<string, string>,
	}),
	actions: {
		ensure() {
			if (Date.now() - this.loadedAt < FRESH_MS) return;
			return inflight('provider-status', async () => {
				const rows = await useNuxtApp().$customFetch<ProviderStatusResponse[]>('/api/v1/providers/status');
				this.statuses = Object.fromEntries((rows ?? []).map(row => [row.provider_id, row.status]));
				this.loadedAt = Date.now();
			});
		},
	},
});

export function statusKey(status: ProviderStatus) {
	return `${status.level}:${status.incidents.map(incident => incident.name).join('|')}`;
}
