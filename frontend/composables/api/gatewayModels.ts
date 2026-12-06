import {useMainStore} from '~/stores';
import type {AdminGatewayModelResponse} from '~/types/generated/AdminGatewayModelResponse';
import type {SaveGatewayModelRequest} from '~/types/generated/SaveGatewayModelRequest';

export const gatewayModelsPath = '/api/v1/admin/gateway-models';

export const listGatewayModels = () => useNuxtApp().$customFetch<AdminGatewayModelResponse[]>(gatewayModelsPath);

export const getGatewayModel = (id: string) => useNuxtApp().$customFetch<AdminGatewayModelResponse>(`${gatewayModelsPath}/${id}`);

export const saveGatewayModel = (id: string | null, body: SaveGatewayModelRequest) =>
	useNuxtApp().$customFetch<AdminGatewayModelResponse>(id ? `${gatewayModelsPath}/${id}` : gatewayModelsPath, {method: id ? 'PUT' : 'POST', body});

/** Puts `alias` on a gateway model, taking it from the one that had it, or removes it (`null`); answers every gateway model. */
export const setGatewayModelAlias = (alias: string, gatewayModelId: string | null) =>
	useNuxtApp().$customFetch<AdminGatewayModelResponse[]>(`${gatewayModelsPath}/aliases`, {method: 'PUT', body: {alias, gateway_model_id: gatewayModelId}});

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
