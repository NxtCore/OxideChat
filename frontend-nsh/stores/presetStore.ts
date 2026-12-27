import {inflight} from '../../frontend/utils/inflight';
import {useNuxtApp} from '../lib/nuxt';
import {presetsPath, splitPresetKey, presetAsModel} from '../../frontend/utils/presets';
import {defineStore} from '../lib/pinia';
import {useModelStore} from './modelStore';
import {useBudgetStore} from './budgetStore';
import type {ComposerModel, PresetDraft, PresetResponse, PresetScopesResponse, PresetSlugAvailability, SavePresetRequest} from '../../frontend/types/presets';

export const usePresetStore = defineStore('preset', {
	state: () => ({
		presets: [] as PresetResponse[],
		loaded: false,
		stale: false,
		draft: null as PresetDraft | null,
		scopes: null as PresetScopesResponse | null,
	}),

	getters: {
		byKey: state => (key: string) => state.presets.find(preset => preset.key === key) ?? null,
		usable: state => state.presets.filter(preset => !preset.unavailable && preset.base_model),
	},

	actions: {
		async ensurePresets() {
			if (this.loaded && !this.stale) return;
			await inflight('presets', async () => {
				try {
					const {$customFetch} = useNuxtApp();
					this.presets = await $customFetch<PresetResponse[]>(presetsPath);
					this.loaded = true;
					this.stale = false;
					useModelStore().refreshSelectedPreset(this.presets);
				} catch (e) {
					console.error('Failed to load presets:', e);
				}
			});
		},

		async ensureScopes() {
			if (this.scopes) return;
			await inflight('preset-scopes', async () => {
				try {
					const {$customFetch} = useNuxtApp();
					this.scopes = await $customFetch<PresetScopesResponse>(`${presetsPath}/scopes`);
				} catch (e) {
					console.error('Failed to load preset scopes:', e);
				}
			});
		},

		async modelForKey(key: string): Promise<ComposerModel | null> {
			await this.ensurePresets();
			const {key: presetKey, level} = splitPresetKey(key);
			const preset = this.byKey(presetKey);
			return preset && !preset.unavailable ? presetAsModel(preset, level, useBudgetStore().isModelBlocked) : null;
		},

		async fetchPreset(id: string): Promise<PresetResponse> {
			const {$customFetch} = useNuxtApp();
			return await $customFetch<PresetResponse>(`${presetsPath}/${id}`);
		},

		async createPreset(body: SavePresetRequest): Promise<PresetResponse> {
			const {$customFetch} = useNuxtApp();
			const created = await $customFetch<PresetResponse>(presetsPath, {method: 'POST', body});
			await this.ensurePresets();
			return created;
		},

		async updatePreset(id: string, body: SavePresetRequest): Promise<PresetResponse> {
			const {$customFetch} = useNuxtApp();
			const updated = await $customFetch<PresetResponse>(`${presetsPath}/${id}`, {method: 'PUT', body});
			await this.ensurePresets();
			return updated;
		},

		async deletePreset(id: string) {
			const {$customFetch} = useNuxtApp();
			await $customFetch(`${presetsPath}/${id}`, {method: 'DELETE'});
			await this.ensurePresets();
		},

		async checkSlug(slug: string, excludeId?: string): Promise<PresetSlugAvailability> {
			const {$customFetch} = useNuxtApp();
			const params: Record<string, string> = {slug};
			if (excludeId) params.exclude_id = excludeId;
			return await $customFetch<PresetSlugAvailability>(`${presetsPath}/check-slug`, {params});
		},
	},
});
