import {useNuxtApp} from '../../lib/nuxt';
import {useMainStore} from '../../stores';
import type {AdminGatewayModelResponse} from '../../../frontend/types/generated/AdminGatewayModelResponse';
import type {GatewayAliasesResponse} from '../../../frontend/types/generated/GatewayAliasesResponse';
import type {ModelAliasResponse} from '../../../frontend/types/generated/ModelAliasResponse';
import type {SaveGatewayModelRequest} from '../../../frontend/types/generated/SaveGatewayModelRequest';

export const gatewayModelsPath = '/api/v1/admin/gateway-models';

export const listGatewayModels = () => useNuxtApp().$customFetch<AdminGatewayModelResponse[]>(gatewayModelsPath);

export const getGatewayModel = (id: string) => useNuxtApp().$customFetch<AdminGatewayModelResponse>(`${gatewayModelsPath}/${id}`);

export const saveGatewayModel = (id: string | null, body: SaveGatewayModelRequest) =>
	useNuxtApp().$customFetch<AdminGatewayModelResponse>(id ? `${gatewayModelsPath}/${id}` : gatewayModelsPath, {method: id ? 'PUT' : 'POST', body});

/** Turns a gateway model on or off without sending its other settings again. */
export const setGatewayModelEnabled = (id: string, enabled: boolean) =>
	useNuxtApp().$customFetch<AdminGatewayModelResponse>(`${gatewayModelsPath}/${id}/enabled`, {method: 'PUT', body: {enabled}});

/** What an alias names: a gateway model or a provider model; neither removes the alias. */
export type AliasTarget = {gateway_model_id?: string | null; model_id?: string | null};

/** The aliases that name a provider model directly. */
export const listModelAliases = () => useNuxtApp().$customFetch<ModelAliasResponse[]>(`${gatewayModelsPath}/aliases`);

/** Puts `alias` on `target`, taking it from the model that had it, or removes it; answers every alias. */
export const setGatewayModelAlias = (alias: string, target: AliasTarget) =>
	useNuxtApp().$customFetch<GatewayAliasesResponse>(`${gatewayModelsPath}/aliases`, {method: 'PUT', body: {alias, ...target}});

export const deleteGatewayModel = (id: string) => useNuxtApp().$customFetch(`${gatewayModelsPath}/${id}`, {method: 'DELETE'});

/** The request that saves `model` as it is, for toggles and copies made from the list. */
export function gatewayModelRequest(model: AdminGatewayModelResponse): SaveGatewayModelRequest {
	return {
		name: model.name,
		enabled: model.enabled,
		retries: model.retries,
		first_chunk_timeout_ms: model.first_chunk_timeout_ms,
		aliases: [...model.aliases],
		targets: model.targets.map(({model_id, priority, weight}) => ({model_id, priority, weight})),
	};
}

/** The translated message of a refused save, from the server's `details.reason`. */
export function gatewayModelError(error: any): string {
	const reason = error?.data?.errors?.[0]?.details?.reason ?? error?.data?.details?.reason;
	return useMainStore().getTranslation(reason ? `gateway_models.error.${reason}` : 'gateway_models.error.save');
}
