import type {CreatedScimTokenResponse} from '~/types/generated/CreatedScimTokenResponse';
import type {ScimTokensResponse} from '~/types/generated/ScimTokensResponse';

export const scimTokens = () => useNuxtApp().$customFetch<ScimTokensResponse>('/api/v1/admin/scim/tokens');

export const createScimToken = (body: {name: string; provider_id: string}) => useNuxtApp().$customFetch<CreatedScimTokenResponse>('/api/v1/admin/scim/tokens', {method: 'POST', body});

export const revokeScimToken = (id: string) => useNuxtApp().$customFetch(`/api/v1/admin/scim/tokens/${id}`, {method: 'DELETE'});
