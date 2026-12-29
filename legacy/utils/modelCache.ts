import type {ModelList, PaginatedResponse, ProviderOptionsResponse} from '../types/chat';
import type {ComposerModel} from '../types/presets';
import {inflight, sessionEpoch} from './inflight';
import {isPresetKey} from './presets';

interface ModelApi {
	models(path: string, options?: {params: Record<string, string>}): Promise<PaginatedResponse<ModelList>>;
	preset(key: string): Promise<ComposerModel | null>;
	providers(id: string): Promise<ProviderOptionsResponse>;
}

export function modelCacheState() {
	return {
		models: [] as ModelList[],
		modelsLoading: false,
		modelsLoaded: false,
		modelsLoadFailed: false,
		stale: false,
		providerOptionsRevision: 0,
		providerOptionsByModel: new Map<string, ProviderOptionsResponse | null>(),
	};
}

interface ModelStore extends ReturnType<typeof modelCacheState> {
	selectedModel: ComposerModel | null;
	providerOptionsModelId: string | null;
	selectedProviderSlug: string | null;
	providerRoutingMode: 'prefer' | 'lock';
	resetComposerToDefaults(): Promise<void>;
	fetchModels(options?: {skipDefaultReset?: boolean}): Promise<void>;
	findModelByKey(key: string): Promise<ComposerModel | null>;
	providerOptionsFor(id: string): Promise<ProviderOptionsResponse | undefined>;
	setProviderSelection(slug: string | null): void;
}

export function createModelCache(api: ModelApi) {
	const missingModelKeys = new Set<string>();
	const actions = {
		invalidateModels() {
			this.stale = true;
			this.modelsLoading = false;
			this.providerOptionsRevision++;
			this.providerOptionsByModel = new Map();
			missingModelKeys.clear();
		},

		async fetchModels(opts: {skipDefaultReset?: boolean} = {}) {
			const myEpoch = sessionEpoch();
			const revision = this.providerOptionsRevision;
			await inflight(`models:${revision}`, async () => {
				this.modelsLoading = true;
				this.modelsLoadFailed = false;
				try {
					const models = await api.models('/api/v1/models?size=100');
					if (myEpoch !== sessionEpoch() || revision !== this.providerOptionsRevision) return;
					this.models = models.items;
					this.modelsLoaded = true;
					missingModelKeys.clear();
					this.stale = false;
				} catch (e) {
					if (myEpoch !== sessionEpoch() || revision !== this.providerOptionsRevision) return;
					this.modelsLoadFailed = true;
					console.error('Failed to fetch models:', e);
				} finally {
					if (myEpoch === sessionEpoch() && revision === this.providerOptionsRevision) this.modelsLoading = false;
				}
			});

			if (myEpoch === sessionEpoch() && revision === this.providerOptionsRevision && !opts.skipDefaultReset && !this.selectedModel && this.models.length > 0) {
				await this.resetComposerToDefaults();
			}
		},

		async ensureModel(modelKey: string): Promise<void> {
			if (!isPresetKey(modelKey)) await this.findModelByKey(modelKey);
		},

		async findModelByKey(modelKey: string): Promise<ComposerModel | null> {
			if (isPresetKey(modelKey)) return api.preset(modelKey);
			const session = sessionEpoch();
			let model = this.models.find(m => m.model_id === modelKey) ?? null;
			if (model) return model;

			if (this.models.length === 0 && !this.modelsLoaded) {
				await this.fetchModels({skipDefaultReset: true});
				if (session !== sessionEpoch()) return null;
				model = this.models.find(m => m.model_id === modelKey) ?? null;
				if (model) return model;
			}

			if (missingModelKeys.has(modelKey)) return null;
			const revision = this.providerOptionsRevision;
			await inflight(`model:${revision}:${modelKey}`, async () => {
				try {
					const result = await api.models('/api/v1/models', {params: {query: modelKey, size: '10'}});
					if (session !== sessionEpoch() || revision !== this.providerOptionsRevision) return;
					const exact = result.items.find(m => m.model_id === modelKey);
					if (exact) {
						if (!this.models.some(m => m.id === exact.id)) this.models.push(exact);
					} else if (!result.has_more) missingModelKeys.add(modelKey);
				} catch (e) {
					if (session === sessionEpoch()) console.error('Failed to fetch model for chat hydration:', e);
				}
			});
			if (session !== sessionEpoch() || revision !== this.providerOptionsRevision) return null;
			return this.models.find(m => m.model_id === modelKey) ?? null;
		},

		async providerOptionsFor(modelId: string): Promise<ProviderOptionsResponse | undefined> {
			const cache = this.providerOptionsByModel;
			const cached = cache.get(modelId);
			if (cached) return cached;
			const epoch = sessionEpoch();
			await inflight(`provider-options:${this.providerOptionsRevision}:${modelId}`, async () => {
				cache.set(modelId, null);
				try {
					const res = await api.providers(modelId);
					if (epoch === sessionEpoch() && cache === this.providerOptionsByModel) cache.set(modelId, res);
				} catch (error) {
					if (epoch !== sessionEpoch() || cache !== this.providerOptionsByModel) return;
					cache.delete(modelId);
					console.error('Failed to load provider options:', error);
				}
			});
			if (epoch !== sessionEpoch() || cache !== this.providerOptionsByModel) return;
			return cache.get(modelId) ?? undefined;
		},

		async loadProviderOptions(): Promise<void> {
			const modelId = this.providerOptionsModelId;
			if (!modelId) return;
			const cache = this.providerOptionsByModel;
			const res = await this.providerOptionsFor(modelId);
			if (!res || cache !== this.providerOptionsByModel || modelId !== this.providerOptionsModelId || this.providerRoutingMode === 'lock') return;
			const picked = this.selectedProviderSlug;
			if (picked && res.options?.length && !res.options.some(o => o.provider_slug === picked)) this.setProviderSelection(null);
		},
	} satisfies ThisType<ModelStore>;
	return {actions, clear: () => missingModelKeys.clear()};
}
