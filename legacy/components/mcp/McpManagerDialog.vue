<template>
	<ShadDialog :open="open" @update:open="$emit('update:open', $event)">
		<ShadDialogContent class="max-h-[90dvh] overflow-y-auto p-4 sm:max-w-[560px] sm:p-6">
			<ShadDialogHeader class="pr-6 text-left">
				<ShadDialogTitle>{{ store.getTranslation(editing ? (editingId ? 'mcp.edit' : 'mcp.add') : 'mcp.manage_title') }}</ShadDialogTitle>
				<ShadDialogDescription v-if="editing || !hasAccounts">{{ store.getTranslation('mcp.manage_description') }}</ShadDialogDescription>
				<ShadDialogDescription v-else class="sr-only">{{ store.getTranslation('mcp.accounts.description') }}</ShadDialogDescription>
			</ShadDialogHeader>

			<Loader2 v-if="loading" class="mx-auto my-6 size-5 animate-spin" />
			<ShadTabs v-else-if="!editing" v-model="tab" class="min-w-0 gap-4">
				<ShadTabsList v-if="hasAccounts" class="grid w-full grid-cols-2">
					<ShadTabsTrigger value="accounts">{{ store.getTranslation('mcp.accounts.title') }}</ShadTabsTrigger>
					<ShadTabsTrigger value="servers" data-testid="mcp-servers-tab">{{ store.getTranslation('mcp.accounts.servers') }}</ShadTabsTrigger>
				</ShadTabsList>
				<ShadTabsContent v-if="hasAccounts" value="accounts">
					<McpAccounts />
				</ShadTabsContent>
				<ShadTabsContent value="servers" class="space-y-3">
					<div v-if="servers.length === 0" class="py-6 text-center text-sm text-muted-foreground">
						{{ store.getTranslation('mcp.no_servers') }}
					</div>
					<div v-else class="divide-y divide-border">
						<div v-for="server in servers" :key="server.id" class="py-3">
							<div class="flex flex-wrap items-center gap-2">
								<span class="w-full break-all text-sm font-medium text-foreground">{{ server.name }}</span>
								<ShadBadge variant="secondary" class="text-xs uppercase">{{ server.transport }}</ShadBadge>
								<ShadBadge :variant="healthVariant(server.health_status)" class="text-xs">{{ healthLabel(server.health_status) }}</ShadBadge>
								<span class="mr-auto text-xs text-muted-foreground">{{ server.discovered_tools.length }} {{ store.getTranslation('mcp.discovered_tools') }}</span>
								<ShadSwitch :aria-label="server.name" :model-value="server.is_enabled" @update:model-value="toggleEnabled(server, $event)" />
								<ShadButton v-if="admin" size="icon" variant="ghost" class="h-8 w-8" :title="store.getTranslation('mcp.health_check')" :disabled="busyId === server.id" :data-testid="`mcp-health-${server.id}`" @click="checkHealth(server)">
									<Activity class="h-4 w-4" />
								</ShadButton>
								<ShadButton size="icon" variant="ghost" class="h-8 w-8" :title="store.getTranslation('mcp.discover')" :disabled="busyId === server.id" @click="discover(server)">
									<RefreshCw class="h-4 w-4" :class="busyId === server.id ? 'animate-spin' : ''" />
								</ShadButton>
								<ShadButton size="icon" variant="ghost" class="h-8 w-8" :title="store.getTranslation('mcp.edit')" @click="startEdit(server)">
									<Pencil class="h-4 w-4" />
								</ShadButton>
								<ShadButton size="icon" variant="ghost" class="h-8 w-8 text-destructive" :title="store.getTranslation('mcp.delete')" @click="remove(server)">
									<Trash2 class="h-4 w-4" />
								</ShadButton>
							</div>
							<div v-if="server.discovered_tools.length" class="mt-1 flex flex-wrap gap-1 pl-1">
								<ShadBadge v-for="name in server.discovered_tools" :key="name" variant="outline" class="max-w-full break-all whitespace-normal text-xs">{{ name }}</ShadBadge>
							</div>
						</div>
					</div>

					<ShadButton size="sm" class="w-full" data-testid="mcp-add-server" @click="editing = true">
						<Plus class="size-4" /> {{ store.getTranslation('mcp.add') }}
					</ShadButton>
				</ShadTabsContent>
			</ShadTabs>

			<div v-else class="grid min-w-0 gap-4">
				<label class="grid gap-1.5 text-sm font-medium">
					{{ store.getTranslation('mcp.name') }}
					<ShadInput v-model="form.name" :placeholder="store.getTranslation('mcp.name_placeholder')" />
				</label>
				<label class="grid gap-1.5 text-sm font-medium">
					{{ store.getTranslation('mcp.url') }}
					<ShadInput v-model="form.url" :placeholder="store.getTranslation('mcp.url_placeholder')" />
				</label>
				<McpOAuthFields v-if="!isLocalMcpUrl(form.url)" v-model="form.oauth" />
				<details :open="!!form.headers">
					<summary class="cursor-pointer text-sm font-medium">{{ store.getTranslation('mcp.headers') }}</summary>
					<HeaderEditor v-model="form.headers" class="mt-2" />
				</details>
				<div class="flex items-center gap-2">
					<ShadButton :disabled="!canSave || saving" @click="save">
						<Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
						<Plus v-else-if="!editingId" class="h-4 w-4" />
						<Check v-else class="h-4 w-4" />
						{{ store.getTranslation('mcp.save') }}
					</ShadButton>
					<ShadButton :disabled="saving" variant="ghost" @click="resetForm">{{ store.getTranslation('mcp.cancel') }}</ShadButton>
				</div>
			</div>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {ref, reactive, computed, watch} from 'vue';
import {Activity, Check, Loader2, Pencil, Trash2, Plus, RefreshCw} from 'lucide-vue-next';
import HeaderEditor from '@/components/settings/HeaderEditor.vue';
import McpAccounts from './McpAccounts.vue';
import McpOAuthFields from './McpOAuthFields.vue';
import {mcpErrorMessage, oauthFormFrom, withOAuth} from '~/utils/mcp';
import {useMainStore} from '@/stores';
import {useMcpConnectionStore} from '~/stores/mcpConnectionStore';
import {usePreferencesStore} from '@/stores/preferencesStore';
import type {McpServer} from '~/types/chat';
import {isLocalMcpUrl, localMcpRequest} from '~/utils/localMcp';

const props = defineProps<{open: boolean; admin?: boolean}>();
const emit = defineEmits<{(e: 'update:open', value: boolean): void; (e: 'changed'): void}>();

const store = useMainStore();
const preferencesStore = usePreferencesStore();

const accounts = useMcpConnectionStore();
const hasAccounts = computed(() => !props.admin && accounts.servers.length > 0);
const loading = ref(false);
const editing = ref(false);
const tab = ref('servers');
const servers = ref<McpServer[]>([]);
const editingId = ref<string | null>(null);
const saving = ref(false);
const busyId = ref<string | null>(null);

const form = reactive({
	name: '',
	transport: 'http',
	url: '',
	headers: '',
	oauth: oauthFormFrom(null),
});

const canSave = computed(() => {
	if (form.name.trim() === '') return false;
	return form.url.trim() !== '';
});

watch(
	() => props.open,
	async isOpen => {
		if (isOpen) {
			resetForm();
			loading.value = true;
			try {
				await load();
				tab.value = hasAccounts.value ? 'accounts' : 'servers';
			} finally {
				loading.value = false;
			}
		}
	}
);

async function load() {
	if (!props.admin) {
		await Promise.all([preferencesStore.ensureTools(), accounts.ensure(true)]);
		servers.value = preferencesStore.userMcpServers;
		return;
	}
	try {
		const result = await mcpServers(props.admin);
		servers.value = (result as McpServer[]) ?? [];
	} catch (e) {
		console.error('Failed to load MCP servers:', e);
	}
}

function notifyError(e: any, fallbackKey: string) {
	const message = e?.data?.errors?.[0]?.message || store.getTranslation(fallbackKey);
	store.toast(message, {type: 'error'});
}

function buildConnectionConfig(): Record<string, any> {
	let headers: Record<string, string> = {};
	if (form.headers.trim()) {
		try {
			headers = JSON.parse(form.headers);
		} catch {
			headers = {};
		}
	}
	const config = {url: form.url.trim(), headers};
	return isLocalMcpUrl(config.url) ? config : withOAuth(config, form.oauth);
}

function resetForm() {
	editing.value = false;
	editingId.value = null;
	form.name = '';
	form.transport = 'http';
	form.url = '';
	form.headers = '';
	form.oauth = oauthFormFrom(null);
}

function startEdit(server: McpServer) {
	editing.value = true;
	editingId.value = server.id;
	form.name = server.name;
	form.transport = 'http';
	form.url = server.connection_config?.url ?? '';
	const rawHeaders = server.connection_config?.headers;
	form.headers = rawHeaders && Object.keys(rawHeaders).length > 0 ? JSON.stringify(rawHeaders, null, 2) : '';
	form.oauth = oauthFormFrom(server.connection_config);
}

async function save() {
	if (!canSave.value) return;
	saving.value = true;
	const body = {name: form.name.trim(), transport: form.transport, connection_config: buildConnectionConfig()};
	try {
		const isNew = !editingId.value;
		const saved = (await saveMcpServer(props.admin, editingId.value ?? undefined, body)) as McpServer;
		await load();
		resetForm();
		if (hasAccounts.value && accounts.servers.some(server => server.id === saved.id)) tab.value = 'accounts';
		emit('changed');
		if (isNew && !saved.connection_config?.oauth) await discover(saved);
	} catch (e) {
		notifyError(e, editingId.value ? 'mcp.update_failed' : 'mcp.create_failed');
	} finally {
		saving.value = false;
	}
}

async function toggleEnabled(server: McpServer, value: boolean) {
	try {
		await saveMcpServer(props.admin, server.id, {is_enabled: value});
		await load();
		emit('changed');
	} catch (e) {
		notifyError(e, 'mcp.update_failed');
	}
}

async function discover(server: McpServer) {
	const local = !props.admin && isLocalMcpUrl(server.connection_config?.url);
	busyId.value = server.id;
	try {
		if (local) {
			const result = await localMcpRequest(server.connection_config ?? {}, 'tools/list');
			if (!Array.isArray(result?.tools)) throw new Error('Invalid MCP tools/list response');
			await syncMcpTools(false, server.id, result.tools);
		} else {
			await discoverMcpServer(props.admin, server.id);
		}

		await load();
		emit('changed');
	} catch (e) {
		if (local) notifyError(e, 'mcp.local_unreachable');
		else store.toast(mcpErrorMessage(e, 'mcp.discover_failed'), {type: 'error'});
	} finally {
		busyId.value = null;
	}
}

async function checkHealth(server: McpServer) {
	busyId.value = server.id;
	try {
		await checkMcpHealth(server.id);
		await load();
	} catch (e) {
		notifyError(e, 'mcp.health_check_failed');
	} finally {
		busyId.value = null;
	}
}

async function remove(server: McpServer) {
	try {
		await deleteMcpServer(props.admin, server.id);
		if (editingId.value === server.id) await load();
		resetForm();
		if (hasAccounts.value && accounts.servers.some(server => server.id === saved.id)) tab.value = 'accounts';
		emit('changed');
	} catch (e) {
		notifyError(e, 'mcp.delete_failed');
	}
}

function healthLabel(status: string | null): string {
	if (status === 'healthy') return store.getTranslation('mcp.health_healthy');
	if (status === 'unhealthy') return store.getTranslation('mcp.health_unhealthy');
	return store.getTranslation('mcp.health_unknown');
}

function healthVariant(status: string | null): 'default' | 'secondary' | 'destructive' {
	if (status === 'healthy') return 'default';
	if (status === 'unhealthy') return 'destructive';
	return 'secondary';
}
</script>
