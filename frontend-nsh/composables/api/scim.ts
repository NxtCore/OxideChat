import {useNuxtApp} from '../../lib/nuxt';
import type {CreatedScimTokenResponse} from '../../../frontend/types/generated/CreatedScimTokenResponse';
import type {ScimTokensResponse} from '../../../frontend/types/generated/ScimTokensResponse';

export const scimTokens = () => useNuxtApp().$customFetch<ScimTokensResponse>('/api/v1/admin/scim/tokens');

export const createScimToken = (body: {name: string; provider_id: string}) =>
	useNuxtApp().$customFetch<CreatedScimTokenResponse>('/api/v1/admin/scim/tokens', {method: 'POST', body});

export const revokeScimToken = (id: string) => useNuxtApp().$customFetch(`/api/v1/admin/scim/tokens/${id}`, {method: 'DELETE'});
