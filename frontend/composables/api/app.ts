import {useNuxtApp} from '../../lib/nuxt';
import type {ConfigFileCheckResponse} from '../../../legacy/types/generated/ConfigFileCheckResponse';
import type {ConfigFileExport} from '../../../legacy/types/generated/ConfigFileExport';
import type {ConfigFileResponse} from '../../../legacy/types/generated/ConfigFileResponse';
import type {ConfigFileStatus} from '../../../legacy/types/generated/ConfigFileStatus';
export const patchAdminConfig = (body: object) => useNuxtApp().$customFetch('/api/v1/admin/config', {method: 'PATCH', body});

export const configFile = () => useNuxtApp().$customFetch<ConfigFileResponse>('/api/v1/admin/config/file');

export const configFileStatus = () => useNuxtApp().$customFetch<ConfigFileStatus>('/api/v1/admin/config/file/status');

export const checkConfigFile = (body: {content: string}) => useNuxtApp().$customFetch<ConfigFileCheckResponse>('/api/v1/admin/config/file/check', {method: 'POST', body});

export const exportConfigFile = (onlyNew: boolean) => useNuxtApp().$customFetch<ConfigFileExport>(`/api/v1/admin/config/file/export?only_new=${onlyNew}`);

export const upstreamProviders = <T>() => useNuxtApp().$customFetch<T[]>('/api/v1/admin/upstream-providers');

export const syncUpstreamProviders = <T>() => useNuxtApp().$customFetch<T>('/api/v1/admin/upstream-providers/sync', {method: 'POST'});

export const oauthProviders = <T>() => useNuxtApp().$customFetch<T[]>('/api/v1/admin/oauth-providers');

export const oauthPresets = <T>() => useNuxtApp().$customFetch<T[]>('/api/v1/admin/oauth-providers/presets');

export const createOauthProvider = (body: object) => useNuxtApp().$customFetch('/api/v1/admin/oauth-providers', {method: 'POST', body});

export const updateOauthProvider = (id: string, body: object) => useNuxtApp().$customFetch(`/api/v1/admin/oauth-providers/${id}`, {method: 'PUT', body});

export const deleteOauthProvider = (id: string) => useNuxtApp().$customFetch(`/api/v1/admin/oauth-providers/${id}`, {method: 'DELETE'});

export const adminTranslations = <T>() => useNuxtApp().$customFetch<T>('/api/v1/admin/i18n');

export const saveTranslation = (body: object) => useNuxtApp().$customFetch('/api/v1/admin/i18n/translations', {method: 'PUT', body});

export const mySessions = <T>() => useNuxtApp().$customFetch<T>('/api/v1/users/@me/sessions');

export const revokeMySession = (id: string) => useNuxtApp().$customFetch(`/api/v1/users/@me/sessions/${id}`, {method: 'DELETE'});

export const checkHealth = () => useNuxtApp().$customFetch('/api/v1/health');

export const oauthUrl = (provider: string) => `/api/v1/auth/oauth/${provider}`;
