<template>
	<div data-testid="mcp-accounts">
		<p class="pb-2 text-sm text-muted-foreground">{{ store.getTranslation('mcp.accounts.description') }}</p>
		<section v-for="server in servers" :key="server.id" class="space-y-3 border-b py-4 last:border-0 last:pb-0" :data-testid="`mcp-accounts-${server.name}`">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div class="min-w-0">
					<h3 class="break-all text-sm font-semibold">{{ server.name }}</h3>
					<p class="text-xs text-muted-foreground">
						<span v-if="server.shared">{{ store.getTranslation('mcp.accounts.shared') }}</span>
						<span v-if="server.shared && !server.accounts.length"> · </span>
						<span v-if="!server.accounts.length">{{ store.getTranslation('mcp.accounts.none') }}</span>
					</p>
				</div>
				<ShadButton v-if="adding !== server.id" size="sm" :variant="server.accounts.length ? 'outline' : 'default'" :disabled="busy" data-testid="mcp-account-add" @click="begin(server.id)">
					<Plus class="size-4" /> {{ store.getTranslation('mcp.accounts.add') }}
				</ShadButton>
			</div>
			<form v-if="adding === server.id" class="grid gap-2 rounded-md bg-muted/50 p-3" @submit.prevent="connect(server.id, label)" @keydown.esc.stop.prevent="!busy && (adding = null)">
				<label class="grid gap-1.5 text-sm font-medium">
					{{ store.getTranslation('mcp.accounts.label') }}
					<ShadInput v-model="label" v-focus :disabled="busy" :placeholder="store.getTranslation('mcp.accounts.label_placeholder')" maxlength="50" data-testid="mcp-account-label" />
				</label>
				<p v-if="duplicate" role="alert" class="text-xs text-destructive">{{ store.getTranslation('mcp.accounts.duplicate') }}</p>
				<div class="flex justify-end gap-2">
					<ShadButton type="button" size="sm" variant="ghost" :disabled="busy" @click="adding = null">{{ store.getTranslation('mcp.cancel') }}</ShadButton>
					<ShadButton type="submit" size="sm" :disabled="busy || !label.trim() || duplicate" :aria-busy="connecting" data-testid="mcp-account-connect">
						<span aria-live="polite">{{ store.getTranslation(connecting ? 'mcp.accounts.connecting' : 'mcp.accounts.connect') }}</span>
						<Loader2 v-if="connecting" class="size-4 animate-spin" />
						<ArrowUpRight v-else class="size-4" />
					</ShadButton>
				</div>
			</form>
			<div v-for="connection in server.accounts" :key="connection.id" class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" :data-testid="`mcp-account-${connection.label}`">
				<form v-if="renaming?.id === connection.id" class="grid w-full gap-2" @submit.prevent="rename(connection)" @keydown.esc.stop.prevent="!busy && (renaming = null)">
					<label class="grid gap-1.5 font-medium">
						{{ store.getTranslation('mcp.accounts.label') }}
						<ShadInput v-model="label" v-focus :disabled="busy" maxlength="50" data-testid="mcp-rename-label" />
					</label>
					<p v-if="duplicate" role="alert" class="text-xs text-destructive">{{ store.getTranslation('mcp.error.label_taken') }}</p>
					<div class="flex justify-end gap-2">
						<ShadButton type="button" size="sm" variant="ghost" :disabled="busy" @click="renaming = null">{{ store.getTranslation('mcp.cancel') }}</ShadButton>
						<ShadButton type="submit" size="sm" :disabled="busy || !label.trim() || duplicate || label.trim() === connection.label" data-testid="mcp-rename-save">
							<Loader2 v-if="pending === 'rename'" class="size-4 animate-spin" />
							{{ store.getTranslation('mcp.save') }}
						</ShadButton>
					</div>
				</form>
				<template v-else-if="removing === connection.id">
					<p class="w-full break-all">{{ store.getTranslation('mcp.accounts.confirm', {label: connection.label}) }}</p>
					<ShadButton size="sm" variant="ghost" :disabled="busy" @click="removing = null">{{ store.getTranslation('mcp.cancel') }}</ShadButton>
					<ShadButton size="sm" variant="destructive" :disabled="busy" data-testid="mcp-confirm-disconnect" @click="disconnect(connection.id)">{{ store.getTranslation('mcp.accounts.disconnect') }}</ShadButton>
				</template>
				<template v-else>
					<div class="flex min-w-0 flex-1 basis-40 items-center gap-2">
						<CircleAlert v-if="connection.needs_reconnect" class="size-4 shrink-0 text-destructive" />
						<CircleCheck v-else class="size-4 shrink-0 text-foreground" />
						<div class="min-w-0">
							<p class="break-all font-medium">{{ connection.label }}</p>
							<p v-if="connection.needs_reconnect" class="text-xs text-destructive">{{ store.getTranslation('mcp.accounts.needs_reconnect') }}</p>
							<p v-if="connection.account" class="break-all text-xs text-muted-foreground">{{ connection.account }}</p>
						</div>
					</div>
					<ShadButton v-if="connection.needs_reconnect" size="sm" variant="outline" :disabled="busy" data-testid="mcp-reconnect" @click="connect(server.id, connection.label, connection.id)">
						<Loader2 v-if="pending === connection.id" class="size-4 animate-spin" />
						{{ store.getTranslation('mcp.accounts.reconnect') }}
					</ShadButton>
					<ShadDropdownMenu>
						<ShadDropdownMenuTrigger as-child>
							<ShadButton size="icon" variant="ghost" :disabled="busy" :aria-label="store.getTranslation('mcp.accounts.actions', {label: connection.label})" data-testid="mcp-account-actions">
								<Loader2 v-if="!connection.needs_reconnect && pending === connection.id" class="size-4 animate-spin" />
								<Ellipsis v-else class="size-4" />
							</ShadButton>
						</ShadDropdownMenuTrigger>
						<ShadDropdownMenuContent align="end">
							<ShadDropdownMenuItem data-testid="mcp-account-rename" @select="startRename(connection)">
								<Pencil /> {{ store.getTranslation('mcp.accounts.rename') }}
							</ShadDropdownMenuItem>
							<ShadDropdownMenuItem v-if="!connection.needs_reconnect" @select="connect(server.id, connection.label, connection.id)">
								<RefreshCw /> {{ store.getTranslation('mcp.accounts.reconnect') }}
							</ShadDropdownMenuItem>
							<ShadDropdownMenuItem class="text-destructive" :data-testid="`mcp-account-disconnect-${connection.label}`" @select="removing = connection.id">
								<Unlink /> {{ store.getTranslation('mcp.accounts.disconnect') }}
							</ShadDropdownMenuItem>
						</ShadDropdownMenuContent>
					</ShadDropdownMenu>
				</template>
			</div>
		</section>
	</div>
</template>

<script setup lang="ts">
import {ArrowUpRight, CircleAlert, CircleCheck, Ellipsis, Loader2, Pencil, Plus, RefreshCw, Unlink} from 'lucide-vue-next';
import type {McpConnectionResponse} from '~/types/generated/McpConnectionResponse';
import {useMainStore} from '@/stores';
import {useMcpConnectionStore} from '~/stores/mcpConnectionStore';
import {mcpErrorMessage} from '~/utils/mcp';

const vFocus = {mounted: (input: HTMLInputElement) => input.focus()};
const store = useMainStore();
const mcpStore = useMcpConnectionStore();
const route = useRoute();
const adding = ref<string | null>(null);
const renaming = ref<McpConnectionResponse | null>(null);
const removing = ref<string | null>(null);
const label = ref('');
const pending = ref<string | null>(null);
const busy = computed(() => pending.value !== null);
const connecting = computed(() => pending.value === 'connect');
const servers = computed(() => mcpStore.servers.map(server => ({
	...server,
	accounts: mcpStore.connections.filter(connection => connection.server_id === server.id),
})));
const duplicate = computed(() => mcpStore.connections.some(connection => connection.server_id === (renaming.value?.server_id ?? adding.value)
	&& connection.id !== renaming.value?.id && connection.label === label.value.trim()));

function begin(id: string) {
	renaming.value = null;
	label.value = '';
	removing.value = null;
	adding.value = id;
}

function startRename(connection: McpConnectionResponse) {
	adding.value = null;
	removing.value = null;
	label.value = connection.label;
	renaming.value = connection;
}

async function rename(connection: McpConnectionResponse) {
	const next = label.value.trim();
	if (busy.value || !next || duplicate.value || next === connection.label) return;
	pending.value = 'rename';
	try {
		await renameMcpConnection(connection.id, {label: next});
		renaming.value = null;
		await mcpStore.ensure();
	} catch (e) {
		store.toast(mcpErrorMessage(e, 'mcp.accounts.rename_failed'), {type: 'error'});
	} finally {
		pending.value = null;
	}
}

async function connect(serverId: string, label: string, action = 'connect') {
	if (busy.value) return;
	pending.value = action;
	try {
		const {authorization_url} = await startMcpConnection(serverId, {label: label.trim(), return_to: route.fullPath});
		window.location.assign(authorization_url);
	} catch (e) {
		store.toast(mcpErrorMessage(e, 'mcp.accounts.connect_failed'), {type: 'error'});
		pending.value = null;
	}
}

async function disconnect(id: string) {
	pending.value = 'disconnect';
	try {
		await deleteMcpConnection(id);
		mcpStore.excluded = mcpStore.excluded.filter(excluded => excluded !== id);
		await mcpStore.ensure();
	} catch (e) {
		store.toast(mcpErrorMessage(e, 'mcp.accounts.disconnect_failed'), {type: 'error'});
	} finally {
		pending.value = null;
	}
}
</script>
