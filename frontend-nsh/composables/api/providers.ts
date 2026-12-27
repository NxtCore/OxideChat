import {useNuxtApp} from '../../lib/nuxt';
import type {ProviderResponse} from '../../../frontend/types/generated/ProviderResponse';
import type {ExchangeRate} from '../../../frontend/types/generated/ExchangeRate';
export const adminProviders = () => useNuxtApp().$customFetch('/api/v1/admin/providers');

export const adminProvider = (id: string) => useNuxtApp().$customFetch<ProviderResponse>(`/api/v1/admin/providers/${id}`);

export const providerCatalog = (id: string, params: Record<string, string>) =>
	useNuxtApp().$customFetch<{has_more: boolean; items: any[]}>(`/api/v1/admin/providers/${id}/catalog`, {params});

export const saveProvider = (id: string | undefined, body: object) =>
	useNuxtApp().$customFetch(id ? `/api/v1/admin/providers/${id}` : '/api/v1/admin/providers', {method: id ? 'PUT' : 'POST', body});

export const exchangeRates = () => useNuxtApp().$customFetch<ExchangeRate[]>('/api/v1/admin/exchange-rates');

export const deleteProvider = (id: string) => useNuxtApp().$customFetch(`/api/v1/admin/providers/${id}`, {method: 'DELETE'});

export const syncProvider = (id: string) => useNuxtApp().$customFetch(`/api/v1/admin/providers/${id}/sync`, {method: 'POST'});

export const testSavedProvider = <T>(id: string) => useNuxtApp().$customFetch<T>(`/api/v1/admin/providers/${id}/test`, {method: 'POST'});

export const testProviderConfig = <T>(body: object) => useNuxtApp().$customFetch<T>('/api/v1/admin/providers/test', {method: 'POST', body});
