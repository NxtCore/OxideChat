import {inflight, sessionEpoch} from '../../legacy/utils/inflight';
import {listGatewayModels, listModelAliases} from '../composables/api/gatewayModels';
import {defineStore} from '../lib/pinia';
import type {AdminGatewayModelResponse} from '../../legacy/types/generated/AdminGatewayModelResponse';
import type {GatewayAliasesResponse} from '../../legacy/types/generated/GatewayAliasesResponse';
import type {ModelAliasResponse} from '../../legacy/types/generated/ModelAliasResponse';

export const useGatewayModelsStore = defineStore('gatewayModels', {
	state: () => ({
		models: [] as AdminGatewayModelResponse[],
		loaded: false,
		stale: false,
		modelAliases: [] as ModelAliasResponse[],
		aliasesLoaded: false,
		aliasesStale: false,
	}),

	actions: {
		async ensureModels() {
			if (this.loaded && !this.stale) return;
			await inflight('gateway-models', async () => {
				const myEpoch = sessionEpoch();
				this.stale = false;
				try {
					const models = await listGatewayModels();
					if (myEpoch !== sessionEpoch()) return;
					this.models = models;
					this.loaded = true;
				} catch (e) {
					if (myEpoch === sessionEpoch()) this.stale = true;
					throw e;
				}
			});
		},

		async ensureModelAliases() {
			if (this.aliasesLoaded && !this.aliasesStale) return;
			await inflight('gateway-model-aliases', async () => {
				const myEpoch = sessionEpoch();
				this.aliasesStale = false;
				try {
					const aliases = await listModelAliases();
					if (myEpoch !== sessionEpoch()) return;
					this.modelAliases = aliases;
					this.aliasesLoaded = true;
				} catch (e) {
					if (myEpoch === sessionEpoch()) this.aliasesStale = true;
					throw e;
				}
			});
		},

		applyAliases(aliases: GatewayAliasesResponse) {
			this.models = aliases.gateway_models;
			this.modelAliases = aliases.model_aliases;
			this.loaded = true;
			this.stale = false;
			this.aliasesLoaded = true;
			this.aliasesStale = false;
		},

		upsertModel(model: AdminGatewayModelResponse) {
			const index = this.models.findIndex(existing => existing.id === model.id);
			if (index >= 0) {
				this.models[index] = model;
			} else if (this.loaded) {
				this.models = [...this.models, model].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
			}
		},

		removeModel(id: string) {
			this.models = this.models.filter(model => model.id !== id);
		},
	},
});
