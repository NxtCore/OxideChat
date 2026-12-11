<template>
	<div v-if="mcpStore.servers.length > 0" class="space-y-2 border-t border-border pt-3" data-testid="mcp-accounts">
		<div>
			<p class="text-sm font-medium text-foreground">{{ store.getTranslation('mcp.accounts.title') }}</p>
			<p class="text-xs text-muted-foreground">{{ store.getTranslation('mcp.accounts.description') }}</p>
		</div>
		<div v-for="server in mcpStore.servers" :key="server.id" class="space-y-1.5 rounded-md border border-border p-2" :data-testid="`mcp-accounts-${server.name}`">
			<div class="flex items-center gap-2">
				<span class="truncate text-sm font-medium text-foreground">{{ server.name }}</span>
				<ShadBadge v-if="server.shared" variant="secondary" class="text-xs">{{ store.getTranslation('mcp.accounts.shared') }}</ShadBadge>
			</div>
			<p v-if="connectionsOf(server.id).length === 0" class="text-xs text-muted-foreground">{{ store.getTranslation('mcp.accounts.none') }}</p>
			<div v-for="connection in connectionsOf(server.id)" :key="connection.id" class="flex items-center gap-2 text-sm" :data-testid="`mcp-account-${connection.label}`">
				<span class="font-medium text-foreground">{{ connection.label }}</span>
				<span v-if="connection.account" class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{{ connection.account }}</span>
				<span v-else class="flex-1" />
				<ShadButton size="sm" variant="ghost" class="h-7" :disabled="busy" @click="connect(server.id, connection.label)">
					{{ store.getTranslation('mcp.accounts.reconnect') }}
				</ShadButton>
				<ShadButton size="sm" variant="ghost" class="h-7 text-destructive" :disabled="busy" :data-testid="`mcp-account-disconnect-${connection.label}`" @click="disconnect(connection.id)">
					{{ store.getTranslation('mcp.accounts.disconnect') }}
				</ShadButton>
			</div>
			<form class="flex items-center gap-2" @submit.prevent="connect(server.id, labels[server.id] ?? '')">
				<ShadInput v-model="labels[server.id]" :placeholder="store.getTranslation('mcp.accounts.label_placeholder')" maxlength="50" class="h-8" data-testid="mcp-account-label" />
				<ShadButton type="submit" size="sm" class="h-8" :disabled="busy || !(labels[server.id] ?? '').trim()" data-testid="mcp-account-connect">
					<Loader2 v-if="busy" class="h-3.5 w-3.5 animate-spin" />
					{{ store.getTranslation('mcp.accounts.connect') }}
				</ShadButton>
			</form>
		</div>
	</div>
</template>

<script setup lang="ts">
import {Loader2} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import {useMcpConnectionStore} from '~/stores/mcpConnectionStore';
import {mcpErrorMessage} from '~/utils/mcp';

const store = useMainStore();
const mcpStore = useMcpConnectionStore();
const route = useRoute();
const labels = reactive<Record<string, string>>({});
const busy = ref(false);

watchEffect(() => {
	if (!mcpStore.loaded || mcpStore.stale) mcpStore.ensure();
});

function connectionsOf(serverId: string) {
	return mcpStore.connections.filter(connection => connection.server_id === serverId);
}

async function connect(serverId: string, label: string) {
	busy.value = true;
	try {
		const {authorization_url} = await startMcpConnection(serverId, {label: label.trim(), return_to: route.fullPath});
		window.location.assign(authorization_url);
	} catch (e) {
		store.toast(mcpErrorMessage(e, 'mcp.accounts.connect_failed'), {type: 'error'});
		busy.value = false;
	}
}

async function disconnect(id: string) {
	busy.value = true;
	try {
		await deleteMcpConnection(id);
		mcpStore.excluded = mcpStore.excluded.filter(excluded => excluded !== id);
		await mcpStore.ensure();
	} catch (e) {
		store.toast(mcpErrorMessage(e, 'mcp.accounts.disconnect_failed'), {type: 'error'});
	} finally {
		busy.value = false;
	}
}
</script>
