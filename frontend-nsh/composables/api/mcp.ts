import {useNuxtApp} from '../../lib/nuxt';
import type {McpConnectionsResponse} from '../../../frontend/types/generated/McpConnectionsResponse';
import type {RenameMcpConnectionRequest} from '../../../frontend/types/generated/RenameMcpConnectionRequest';
import type {StartMcpConnectionRequest} from '../../../frontend/types/generated/StartMcpConnectionRequest';
import type {StartMcpConnectionResponse} from '../../../frontend/types/generated/StartMcpConnectionResponse';

const mcpUrl = (admin: boolean, id = '', part = '') => `/api/v1/${admin ? 'admin/' : ''}mcp-servers${id ? '/' + id : ''}${part}`;

export const mcpServers = (admin: boolean) => useNuxtApp().$customFetch(mcpUrl(admin));

export const mcpServer = (id: string) => useNuxtApp().$customFetch(mcpUrl(true, id));

export const saveMcpServer = (admin: boolean, id: string | undefined, body: object) => useNuxtApp().$customFetch(mcpUrl(admin, id), {method: id ? 'PUT' : 'POST', body});

export const deleteMcpServer = (admin: boolean, id: string) => useNuxtApp().$customFetch(mcpUrl(admin, id), {method: 'DELETE'});

export const discoverMcpServer = (admin: boolean, id: string) => useNuxtApp().$customFetch(mcpUrl(admin, id, '/discover'), {method: 'POST'});

export const checkMcpHealth = (id: string) => useNuxtApp().$customFetch(mcpUrl(true, id, '/health-check'), {method: 'POST'});

export const syncMcpTools = (admin: boolean, id: string, tools: unknown) => useNuxtApp().$customFetch(mcpUrl(admin, id, '/sync-tools'), {method: 'POST', body: {tools}});

export const mcpConnections = (): Promise<McpConnectionsResponse> => useNuxtApp().$customFetch('/api/v1/mcp-connections');

export const startMcpConnection = (serverId: string, body: StartMcpConnectionRequest): Promise<StartMcpConnectionResponse> =>
	useNuxtApp().$customFetch(`/api/v1/mcp-servers/${serverId}/connections`, {method: 'POST', body});

export const renameMcpConnection = (id: string, body: RenameMcpConnectionRequest) => useNuxtApp().$customFetch(`/api/v1/mcp-connections/${id}`, {method: 'PATCH', body});

export const deleteMcpConnection = (id: string) => useNuxtApp().$customFetch(`/api/v1/mcp-connections/${id}`, {method: 'DELETE'});
