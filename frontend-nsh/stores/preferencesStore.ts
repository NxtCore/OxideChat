import {inflight} from '../../frontend/utils/inflight';
import {userTools} from '../composables/api/tools';
import {useNuxtApp} from '../lib/nuxt';
import {defineStore} from '../lib/pinia';
import {useMainStore} from './';
import type {McpServer, UserPreferences, UpdatePreferencesRequest, StreamingAnimation} from '../../frontend/types/chat';
import type {Tool} from '../../frontend/types/tools';

export const usePreferencesStore = defineStore('preferences', {
	state: () => ({
		mcpManagerOpen: false,
		userMcpServers: [] as McpServer[],
		userTools: [] as Tool[],
		toolsLoaded: false,
		toolsStale: false,
	}),

	actions: {
		async ensureTools() {
			if (this.toolsLoaded && !this.toolsStale) return;
			await inflight('tools', async () => {
				try {
					const [tools] = await Promise.all([userTools(), this.fetchUserMcpServers()]);
					this.userTools = Array.isArray(tools) ? (tools as Tool[]) : [];
					this.toolsLoaded = true;
					this.toolsStale = false;
				} catch (e) {
					console.error('Failed to load tools:', e);
				}
			});
		},

		async fetchPreferences() {
			try {
				const {$customFetch} = useNuxtApp();
				useMainStore().preferences = await $customFetch<UserPreferences>('/api/v1/users/@me/preferences');
			} catch (e) {
				console.error('Failed to fetch preferences:', e);
			}
		},

		async fetchUserMcpServers() {
			try {
				const {$customFetch} = useNuxtApp();
				const result = await $customFetch('/api/v1/mcp-servers');
				this.userMcpServers = (result as McpServer[]) ?? [];
			} catch (e) {
				console.error('Failed to fetch user MCP servers:', e);
			}
		},

		async updatePreferences(data: UpdatePreferencesRequest): Promise<boolean> {
			try {
				const {$customFetch} = useNuxtApp();
				const mainStore = useMainStore();
				const updated = await $customFetch('/api/v1/users/@me/preferences', {
					method: 'PATCH',
					body: data,
				});
				mainStore.preferences = updated as UserPreferences;
				return true;
			} catch (e) {
				console.error('Failed to update preferences:', e);
				return false;
			}
		},

		setStreamingAnimation(animation: StreamingAnimation) {
			this.updatePreferences({streaming_animation: animation});
		},
	},
});
