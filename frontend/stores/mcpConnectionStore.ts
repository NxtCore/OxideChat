import {inflight, sessionEpoch} from '../../legacy/utils/inflight';
import {mcpConnections} from '../composables/api/mcp';
import {defineStore} from '../lib/pinia';
import type {McpConnectionResponse} from '../../legacy/types/generated/McpConnectionResponse';
import type {McpOAuthServerSummary} from '../../legacy/types/generated/McpOAuthServerSummary';

export const useMcpConnectionStore = defineStore('mcpConnections', {
	state: () => ({
		servers: [] as McpOAuthServerSummary[],
		connections: [] as McpConnectionResponse[],
		loaded: false,
		stale: false,
		/** The user's MCP accounts the open chat may not use; sent with the next turn. */
		excluded: [] as string[],
	}),

	actions: {
		async ensure(refreshStatus = false) {
			if (this.loaded && !this.stale && !(refreshStatus && this.connections.length)) return;
			await inflight('mcp-connections', async () => {
				const myEpoch = sessionEpoch();
				try {
					const result = await mcpConnections();
					if (myEpoch !== sessionEpoch()) return;
					this.servers = result.servers;
					this.connections = result.connections;
					this.loaded = true;
					this.stale = false;
				} catch (e) {
					console.error('Failed to load MCP accounts:', e);
				}
			});
		},

		toggle(id: string) {
			this.excluded = this.excluded.includes(id) ? this.excluded.filter(excluded => excluded !== id) : [...this.excluded, id];
		},
	},
});
