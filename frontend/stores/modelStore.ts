import {createModelCache, modelCacheState} from '../../legacy/utils/modelCache';
import {useNuxtApp} from '../lib/nuxt';
import {office} from '../lib/office';
import {isPresetKey, splitPresetKey, presetLevelLabel, baseModelId, presetAsModel} from '../../legacy/utils/presets';
import {modelProviderOptions} from '../composables/api/models';
import {defineStore} from '../lib/pinia';
import {useMainStore} from './';
import {useBudgetStore} from './budgetStore';
import {useImageStore} from './imageStore';
import type {ChatMessage, ModelList, PaginatedResponse, ProviderOption, ProviderOptionsResponse} from '../../legacy/types/chat';
import type {ComposerModel, PresetResponse} from '../../legacy/types/presets';
import {usePresetStore} from './presetStore';

let composerSyncEpoch = 0;

/** In an Office pane a chat starts without tools, since the document next to it may tell the model to use them. */
const startingTools = (ids: string[] | null | undefined, locked = false) => (office() && !locked ? [] : [...(ids ?? [])]);

const cache = createModelCache({
	models: (path, options) => useNuxtApp().$customFetch<PaginatedResponse<ModelList>>(path, options),
	preset: key => usePresetStore().modelForKey(key),
	providers: id => modelProviderOptions<ProviderOptionsResponse>(id),
});

export function clearModelStoreCaches() {
	composerSyncEpoch++;
	cache.clear();
}

export const useModelStore = defineStore('model', {
	state: () => ({
		...modelCacheState(),
		selectedModel: null as ComposerModel | null,
		presetFallbackNotice: null as {key: string; model: string} | null,
		contextTokens: 0,
		reasoningEffort: null as string | null,
		reasoningBudget: null as number | null,
		enabledTools: [] as string[],
		selectedProviderSlug: null as string | null,
		providerRoutingMode: 'prefer' as 'prefer' | 'lock',
	}),

	getters: {
		favoriteModels(): ModelList[] {
			return this.models.filter(m => m.is_favorite);
		},

		/** The installation really has no models for the user: no load runs, the last one succeeded and returned none. */
		noModels(): boolean {
			return this.modelsLoaded && !this.modelsLoading && !this.modelsLoadFailed && this.models.length === 0;
		},

		/** The last model load failed and no models are known, so no empty state may claim that none are configured. */
		loadFailed(): boolean {
			return this.modelsLoadFailed && this.models.length === 0;
		},

		groupedModels(): Record<string, ModelList[]> {
			const grouped: Record<string, ModelList[]> = Object.create(null);
			for (const model of this.models) {
				const provider = model.provider.name;
				if (!grouped[provider]) grouped[provider] = [];
				grouped[provider].push(model);
			}
			return grouped;
		},

		hasReasoningCapability: state => (model: ModelList | null) => {
			if (!model) model = state.selectedModel;
			if (!model) return false;
			return model.capabilities.some(c => c === 'REASONING' || c.startsWith('REASONING_'));
		},

		hasConfigurableReasoningCapability: state => (model: ModelList | null) => {
			if (!model) model = state.selectedModel;
			if (!model) return false;
			return model.capabilities.some(c => c.startsWith('REASONING_EFFORT_') || c.startsWith('REASONING_BUDGET_TOKENS_'));
		},

		hasToolCapability: state => (model: ModelList | null) => {
			if (!model) model = state.selectedModel;
			if (!model) return false;
			return model.capabilities.includes('TOOLS');
		},

		hasVisionCapability: state => (model: ModelList | null) => {
			if (!model) model = state.selectedModel;
			if (!model) return false;
			return model.input_modalities.includes('IMAGE');
		},

		availableReasoningEfforts(): string[] {
			if (!this.selectedModel) return [];
			return this.selectedModel.capabilities.filter(c => c.startsWith('REASONING_EFFORT_')).map(c => c.replace('REASONING_EFFORT_', ''));
		},

		hasNoneReasoningOption(): boolean {
			return this.availableReasoningEfforts.includes('NONE');
		},

		isReasoningRequired(): boolean {
			return this.hasReasoningCapability(null) && this.availableReasoningEfforts.length < 2;
		},

		lowestReasoningEffort(): string | null {
			const efforts = this.availableReasoningEfforts;
			if (efforts.length === 0) return null;
			const effortOrder = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH', 'XHIGH'];
			for (const effort of effortOrder) {
				if (efforts.includes(effort)) return effort;
			}
			return efforts[0] || null;
		},

		contextPercentage(): number {
			if (!this.selectedModel?.context_length) return 0;
			return Math.min(100, (this.contextTokens / this.selectedModel.context_length) * 100);
		},

		providerSelectorVisible(): boolean {
			const selector = useMainStore().base?.chat_provider_selector;
			const kind = this.selectedModel?.provider?.kind;
			return !!selector?.enabled && !!kind && selector.provider_kinds.includes(kind);
		},

		providerOptionsModelId(): string | null {
			return this.selectedModel ? baseModelId(this.selectedModel) : null;
		},

		currentProviderOptions(): ProviderOptionsResponse | null | undefined {
			const id = this.providerOptionsModelId;
			return id ? this.providerOptionsByModel.get(id) : undefined;
		},

		providerOptions(): ProviderOption[] {
			return this.currentProviderOptions?.options ?? [];
		},

		providerOptionsUnavailable(): boolean {
			return this.currentProviderOptions?.availability_state === 'USER_UNAVAILABLE';
		},

		providerOptionsLoading(): boolean {
			return this.currentProviderOptions === null;
		},

		selectedProviderName(): string | null {
			const slug = this.selectedProviderSlug;
			if (!slug) return null;
			return this.providerOptions.find(o => (o.provider_slug || '') === slug)?.provider_name || slug;
		},

		isFavoriteModel: _state => (model: ModelList) => {
			return model.is_favorite;
		},
	},

	actions: {
		...cache.actions,

		clearComposer() {
			composerSyncEpoch++;
			this.presetFallbackNotice = null;
			this.applySelectedModel(null);
			this.selectedProviderSlug = null;
			this.providerRoutingMode = 'prefer';
			this.enabledTools = [];
		},

		async resetComposerToDefaults(expectedEpoch?: number) {
			const epoch = expectedEpoch ?? ++composerSyncEpoch;
			const prefs = useMainStore().preferences;
			const key = prefs?.effective_default_model_key;
			if (this.models.length === 0 && !this.modelsLoaded) {
				await this.fetchModels({skipDefaultReset: true});
				if (epoch !== composerSyncEpoch) return;
			}
			const model: ComposerModel | null = (key ? await this.findModelByKey(key) : null) ?? this.models[0] ?? null;
			if (epoch !== composerSyncEpoch) return;
			this.presetFallbackNotice = null;
			this.applySelectedModel(model);
			this.selectedProviderSlug = prefs?.default_provider_slug ?? null;
			this.providerRoutingMode = 'prefer';
			this.enabledTools = model?.preset ? startingTools(model.preset.tool_ids, model.preset.tools_locked) : startingTools(prefs?.default_tools);
		},

		async hydrateComposerFromMessages(messages: ChatMessage[]) {
			const epoch = ++composerSyncEpoch;
			const source = messages.findLast(m => m.role === 'assistant') ?? messages.findLast(m => m.role === 'user');
			if (!source) {
				if (!this.selectedModel) await this.resetComposerToDefaults(epoch);
				return;
			}

			const settings = source.request_settings ?? {};
			const modelKey = source.model_key ?? settings.model_key ?? null;
			this.presetFallbackNotice = null;
			if (modelKey) {
				let model = await this.findModelByKey(modelKey);
				if (epoch !== composerSyncEpoch) return;
				if (!model && isPresetKey(modelKey)) {
					const base = source.model_id ? (this.models.find(m => m.id === source.model_id) ?? null) : null;
					if (base) {
						model = base;
					} else {
						await this.resetComposerToDefaults(epoch);
						if (epoch !== composerSyncEpoch) return;
						model = this.selectedModel;
					}
					this.presetFallbackNotice = model ? {key: 'presets.fallback_notice', model: model.display_name} : null;
				} else if (model?.preset) {
					const wanted = splitPresetKey(modelKey).level;
					if (wanted && model.level?.key !== wanted) {
						const name = model.level ? presetLevelLabel(model.level, useMainStore().getTranslation) : model.display_name;
						this.presetFallbackNotice = {key: 'presets.level_fallback_notice', model: name};
					}
				}
				if (model && model.model_id !== this.selectedModel?.model_id) {
					this.applySelectedModel(model);
				}
			}
			if (!this.selectedModel) {
				await this.resetComposerToDefaults(epoch);
				if (epoch !== composerSyncEpoch) return;
			}

			this.reasoningEffort = source.reasoning_details?.effort ?? null;
			this.reasoningBudget = source.reasoning_details?.budget_tokens ?? null;
			this.selectedProviderSlug = settings.provider_slug ?? null;
			this.providerRoutingMode = settings.provider_routing_mode === 'lock' ? 'lock' : 'prefer';
			this.enabledTools = settings.office_app
				? [...(settings.enabled_tools ?? [])]
				: startingTools(settings.enabled_tools, this.selectedModel?.preset?.tools_locked);
		},

		setProviderSelection(slug: string | null, mode?: 'prefer' | 'lock') {
			this.selectedProviderSlug = slug;
			if (mode) this.providerRoutingMode = mode;
		},

		setSelectedModel(model: ComposerModel | null) {
			composerSyncEpoch++;
			this.applySelectedModel(model);
		},

		applySelectedModel(model: ComposerModel | null) {
			const modelChanged = this.selectedModel?.id !== model?.id;
			this.selectedModel = model;
			if (modelChanged && model?.preset) this.enabledTools = startingTools(model.preset.tool_ids, model.preset.tools_locked);

			if (modelChanged) {
				const prefs = useMainStore().preferences;
				if (model && prefs?.default_model_key && model.model_id === prefs.default_model_key) {
					this.selectedProviderSlug = prefs.default_provider_slug ?? null;
				} else {
					this.selectedProviderSlug = null;
				}
			}

			if (!model) {
				this.reasoningEffort = null;
				this.reasoningBudget = null;
				return;
			}

			const hasNone = model.capabilities.some(c => c === 'REASONING_EFFORT_NONE');
			const hasReasoningCap = model.capabilities.some(c => c === 'REASONING' || c.startsWith('REASONING_'));

			const levelReasoning = model.level?.reasoning;
			const presetReasoning = levelReasoning?.effort || levelReasoning?.budget_tokens ? levelReasoning : model.preset?.reasoning;
			if (model.level) {
				this.reasoningEffort = hasReasoningCap ? (presetReasoning?.effort ?? null) : null;
				this.reasoningBudget = hasReasoningCap ? (presetReasoning?.budget_tokens ?? null) : null;
			} else if (hasReasoningCap && (presetReasoning?.effort || presetReasoning?.budget_tokens)) {
				this.reasoningEffort = presetReasoning.effort ?? null;
				this.reasoningBudget = presetReasoning.budget_tokens ?? null;
			} else if (!hasReasoningCap) {
				this.reasoningEffort = null;
				this.reasoningBudget = null;
			} else if (!hasNone) {
				const efforts = model.capabilities.filter(c => c.startsWith('REASONING_EFFORT_')).map(c => c.replace('REASONING_EFFORT_', ''));
				const effortOrder = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH', 'XHIGH'];
				const lowestEffort = effortOrder.find(e => efforts.includes(e));
				this.reasoningEffort = lowestEffort ? lowestEffort.toLowerCase() : null;
				this.reasoningBudget = null;
			} else {
				this.reasoningEffort = null;
				this.reasoningBudget = null;
			}
		},

		setPresetLevel(levelKey: string) {
			const preset = this.selectedModel?.preset;
			if (!preset || this.selectedModel?.level?.key === levelKey) return;
			const model = presetAsModel(preset, levelKey, useBudgetStore().isModelBlocked);
			if (!model || model.level?.key !== levelKey) return;
			this.selectedProviderSlug = null;
			this.setSelectedModel(model);
		},

		refreshSelectedPreset(presets: PresetResponse[]) {
			const selected = this.selectedModel;
			if (!selected?.preset) return;
			const fresh = presets.find(preset => preset.id === selected.preset!.id);
			const model = fresh && !fresh.unavailable ? presetAsModel(fresh, selected.level?.key, useBudgetStore().isModelBlocked) : null;
			if (!model) return;
			if (model.model_id === selected.model_id && !model.level) {
				this.selectedModel = model;
				return;
			}
			if (model.model_id !== selected.model_id) {
				this.selectedProviderSlug = null;
			}
			this.setSelectedModel(model);
		},

		/** Marks a model in every list that shows it: the composer and the Images page load their own. */
		async toggleFavoriteModel(modelDbId: string): Promise<boolean> {
			const copies = [...this.models, ...useImageStore().models].filter(m => m.id === modelDbId);
			const isFavorite = !(copies[0]?.is_favorite ?? false);
			const show = (value: boolean) => copies.forEach(copy => (copy.is_favorite = value));

			show(isFavorite);

			try {
				const {$customFetch} = useNuxtApp();
				await $customFetch(`/api/v1/models/${modelDbId}/favorite`, {
					method: 'POST',
					body: {is_favorite: isFavorite},
				});
				return true;
			} catch (e) {
				show(!isFavorite);
				console.error('Failed to toggle model favorite:', e);
				return false;
			}
		},

		setReasoningEffort(effort: string | null, isTokenBudget = false) {
			if (isTokenBudget) {
				this.reasoningBudget = effort ? parseInt(effort) : null;
			} else {
				this.reasoningEffort = effort;
			}
		},

		toggleTool(toolName: string) {
			if (this.selectedModel?.preset?.tools_locked) return;
			const index = this.enabledTools.indexOf(toolName);
			if (index === -1) {
				this.enabledTools.push(toolName);
			} else {
				this.enabledTools.splice(index, 1);
			}
		},

		setContextTokens(tokens: number) {
			this.contextTokens = tokens;
		},
	},
});
