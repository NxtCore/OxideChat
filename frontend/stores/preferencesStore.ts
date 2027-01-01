import {inflight, sessionEpoch} from '../../legacy/utils/inflight';
import {userTools} from '../composables/api/tools';
import {useNuxtApp} from '../lib/nuxt';
import {office} from '../lib/office';
import {defineStore} from '../lib/pinia';
import {useMainStore} from './';
import type {McpServer, UserPreferences, UpdatePreferencesRequest, StreamingAnimation} from '../../legacy/types/chat';
import type {OfficeToolResponse} from '../../legacy/types/generated/OfficeToolResponse';
import type {Tool} from '../../legacy/types/tools';

const OFFICE_TOOLS_OFF_KEY = 'oxide-office-tools-off';

function storedToolsOff(): string[] {
	try {
		const names = JSON.parse(localStorage.getItem(OFFICE_TOOLS_OFF_KEY) ?? '[]');
		return Array.isArray(names) ? names : [];
	} catch {
		return [];
	}
}

export const usePreferencesStore = defineStore('preferences', {
	state: () => ({
		mcpManagerOpen: false,
		userMcpServers: [] as McpServer[],
		userTools: [] as Tool[],
		/** The document tools every chat in an Office pane has; empty outside of one. */
		officeTools: [] as OfficeToolResponse[],
		/** The document tools turned off on this device, for every chat. */
		officeToolsOff: storedToolsOff(),
		toolsLoaded: false,
		toolsRevision: 0,
	}),

	actions: {
		invalidateTools() {
			this.toolsLoaded = false;
			this.toolsRevision++;
		},

		toggleOfficeTool(name: string) {
			this.officeToolsOff = this.officeToolsOff.includes(name) ? this.officeToolsOff.filter(other => other !== name) : [...this.officeToolsOff, name];
			try {
				localStorage.setItem(OFFICE_TOOLS_OFF_KEY, JSON.stringify(this.officeToolsOff));
			} catch {}
		},

		async ensureTools() {
			if (this.toolsLoaded) return;
			const revision = this.toolsRevision;
			await inflight(`tools:${revision}`, async () => {
				const epoch = sessionEpoch();
				try {
					const {$customFetch} = useNuxtApp();
					const app = office()?.app;
					const [tools, servers, documentTools] = await Promise.all([
						userTools(),
						$customFetch<McpServer[]>('/api/v1/mcp-servers'),
						app ? $customFetch<OfficeToolResponse[]>(`/api/v1/office/tools?app=${app}`) : [],
					]);
					if (epoch !== sessionEpoch() || revision !== this.toolsRevision) return;
					this.userTools = Array.isArray(tools) ? (tools as Tool[]) : [];
					this.userMcpServers = servers ?? [];
					this.officeTools = documentTools;
					this.toolsLoaded = true;
				} catch (e) {
					if (epoch !== sessionEpoch() || revision !== this.toolsRevision) return;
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

		async updatePreferences(data: UpdatePreferencesRequest): Promise<boolean> {
			const epoch = sessionEpoch();
			try {
				const {$customFetch} = useNuxtApp();
				const mainStore = useMainStore();
				const updated = await $customFetch('/api/v1/users/@me/preferences', {
					method: 'PATCH',
					body: data,
				});
				if (epoch !== sessionEpoch()) return false;
				mainStore.preferences = updated as UserPreferences;
				return true;
			} catch (e) {
				if (epoch === sessionEpoch()) console.error('Failed to update preferences:', e);
				return false;
			}
		},

		setStreamingAnimation(animation: StreamingAnimation) {
			this.updatePreferences({streaming_animation: animation});
		},
	},
});
