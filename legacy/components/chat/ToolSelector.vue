<template>
	<ShadPopover v-model:open="open">
		<ShadPopoverTrigger as-child>
			<button
				type="button"
				data-testid="tool-selector"
				:aria-label="store.getTranslation('chat.tool_selector.title')"
				:class="
					cn(
						'inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors hover:bg-muted',
						modelStore.enabledTools.length > 0 ? 'text-primary' : 'text-muted-foreground',
						props.class
					)
				"
			>
				<Wrench class="h-4 w-4" />
				<span v-if="modelStore.enabledTools.length > 0">{{ modelStore.enabledTools.length }}</span>
			</button>
		</ShadPopoverTrigger>
		<ShadPopoverContent align="start" class="w-80 max-w-[calc(100vw-1rem)] overflow-hidden p-0 text-xs" data-testid="tool-picker">
			<div v-if="showAccounts" class="flex max-h-[var(--reka-popover-content-available-height)] flex-col" data-testid="composer-mcp-accounts">
				<div class="flex items-center gap-2 border-b p-2">
					<button ref="backButton" type="button" class="grid size-8 shrink-0 place-items-center rounded-md hover:bg-muted" :aria-label="store.getTranslation('settings.back')" @click="switchView(false)">
						<ArrowLeft class="size-4" />
					</button>
					<div class="flex-1">
						<p class="font-semibold">{{ store.getTranslation('chat.composer.mcp_accounts') }}</p>
						<p class="text-xs text-muted-foreground">{{ store.getTranslation('mcp.accounts.chat') }}</p>
					</div>
					<span class="pr-1 text-xs tabular-nums text-muted-foreground">{{ accountCount }}</span>
				</div>
				<div class="max-h-80 divide-y overflow-y-auto overscroll-contain px-1">
					<section v-for="group in accountGroups" :key="group.server.id" class="py-1.5">
						<h3 class="flex items-center gap-1.5 px-2 pb-1 text-xs font-medium text-muted-foreground">
							<Server class="size-3.5 shrink-0" />
							<span class="wrap-anywhere">{{ group.server.name }}</span>
						</h3>
						<label
							v-for="account in group.accounts"
							:key="account.id"
							class="flex min-h-9 cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5 hover:bg-muted"
							:data-testid="`composer-mcp-account-${account.label}`"
						>
							<span class="min-w-0">
								<span class="block font-medium wrap-anywhere">{{ account.label }}</span>
								<span v-if="account.account" class="block truncate text-xs text-muted-foreground" :title="account.account">{{ account.account }}</span>
								<span v-if="account.needs_reconnect" class="block text-xs text-destructive">{{ store.getTranslation('mcp.accounts.needs_reconnect') }}</span>
							</span>
							<ShadSwitch :model-value="!mcpStore.excluded.includes(account.id)" :aria-label="`${group.server.name} · ${account.label}`" @update:model-value="mcpStore.toggle(account.id)" />
						</label>
					</section>
				</div>
				<div class="border-t p-1">
					<button type="button" class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted" data-testid="composer-manage-accounts" @click="openMcpManager">
						<Settings2 class="size-3.5 text-muted-foreground" /> {{ store.getTranslation('mcp.accounts.manage') }}
					</button>
				</div>
			</div>
			<div v-else class="flex max-h-[var(--reka-popover-content-available-height)] flex-col overflow-y-auto">
				<div class="border-b border-border p-2">
					<div class="flex items-center justify-between px-1 pb-1.5">
						<span class="font-semibold text-foreground">{{ store.getTranslation('chat.tool_selector.title') }}</span>
						<span v-if="modelStore.enabledTools.length > 0" class="text-xs tabular-nums text-muted-foreground">
							{{ store.getTranslation('chat.tool_selector.count', {count: modelStore.enabledTools.length}) }}
						</span>
					</div>
					<p
						v-if="modelStore.selectedModel?.preset?.tools_locked"
						data-testid="tools-locked-notice"
						class="mx-1 mb-2 flex items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1.5 text-xs text-primary"
					>
						<Lock class="h-3.5 w-3.5 shrink-0" />
						{{ store.getTranslation('presets.tools_locked', {preset: modelStore.selectedModel.preset.name}) }}
					</p>
					<div class="relative">
						<Search class="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
						<ShadInput
							v-model="search"
							type="text"
							:aria-label="store.getTranslation('chat.tool_selector.search_tools')"
							:placeholder="store.getTranslation('chat.tool_selector.search_tools')"
							class="h-8 rounded-md border-border bg-background pl-7 pr-2 text-xs md:text-xs"
						/>
					</div>
					<p v-if="!hasToolSupport" class="px-1 pt-2 text-xs text-warning">
						{{ store.getTranslation('chat.tool_selector.no_tool_support') }}
					</p>
				</div>

				<div class="max-h-72 overflow-y-auto p-1">
					<template v-if="groupedHeads.length > 0">
						<template v-for="group in groupedHeads" :key="group.kind">
							<div class="flex items-center gap-1.5 px-2 py-1.5">
								<component :is="group.icon" class="size-3 text-muted-foreground" />
								<span class="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">{{ group.label }}</span>
								<span class="ml-auto text-[10px] text-muted-foreground">{{ group.heads.length }}</span>
							</div>

							<template v-for="head in group.heads" :key="head.id">
								<button
									v-if="!head.collapsible"
									type="button"
									role="checkbox"
									:aria-checked="isSelected(head.items[0].id)"
									class="group flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
									@click="toggleTool(head.items[0].id)"
								>
									<div
										class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors"
										:class="isSelected(head.items[0].id) ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background'"
									>
										<Check v-if="isSelected(head.items[0].id)" class="h-3 w-3" />
									</div>
									<div class="min-w-0 flex-1">
										<div class="flex items-center justify-between gap-2">
											<span class="truncate font-medium text-foreground">{{ head.label }}</span>
											<span v-if="head.itemCount > 1" class="shrink-0 text-xs tabular-nums text-muted-foreground">{{ head.itemCount }}</span>
										</div>
										<p v-if="head.description" class="truncate text-[11px] text-muted-foreground">{{ head.description }}</p>
									</div>
								</button>

								<ShadCollapsible v-else :open="isExpanded(head.id)" @update:open="val => setExpanded(head.id, val)" as-child>
									<div class="rounded-md transition-colors hover:bg-muted/50">
										<div class="flex items-center gap-2 px-2 py-1.5">
											<button
												type="button"
												role="checkbox"
												:aria-checked="headSelectionState(head) === 'indeterminate' ? 'mixed' : headSelectionState(head) === 'checked'"
												class="inline-flex size-6 min-h-6 min-w-6 shrink-0 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
												:aria-label="`${store.getTranslation('chat.tool_selector.select_all')} ${head.label}`"
												@click="toggleHead(head)"
											>
												<div
													class="flex h-4 w-4 items-center justify-center rounded border transition-colors"
													:class="headSelectionState(head) === 'unchecked' ? 'border-input bg-background' : 'border-primary bg-primary text-primary-foreground'"
												>
													<Check v-if="headSelectionState(head) === 'checked'" class="h-3 w-3" />
													<Minus v-else-if="headSelectionState(head) === 'indeterminate'" class="h-3 w-3" />
												</div>
											</button>
											<ShadCollapsibleTrigger as-child>
												<button type="button" class="flex min-w-0 flex-1 items-center gap-1.5 text-left">
													<ChevronRight class="h-3 w-3 shrink-0 text-muted-foreground transition-transform" :class="isExpanded(head.id) ? 'rotate-90' : ''" />
													<div class="min-w-0 flex-1">
														<div class="flex items-center justify-between gap-2">
															<span class="truncate font-medium text-foreground">{{ head.label }}</span>
															<span class="shrink-0 text-xs tabular-nums text-muted-foreground">{{ head.selectedCount }}/{{ head.items.length }}</span>
														</div>
														<p v-if="head.description" class="truncate text-muted-foreground">{{ head.description }}</p>
													</div>
												</button>
											</ShadCollapsibleTrigger>
										</div>
										<ShadCollapsibleContent>
											<div class="ml-6 border-l border-border pb-1 pl-1">
												<button
													v-for="item in head.items"
													:key="item.id"
													type="button"
													role="checkbox"
													:aria-checked="isSelected(item.id)"
													class="group flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
													@click="toggleTool(item.id)"
												>
													<div
														class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors"
														:class="isSelected(item.id) ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background'"
													>
														<Check v-if="isSelected(item.id)" class="h-3 w-3" />
													</div>
													<div class="min-w-0 flex-1">
														<span class="block truncate font-medium text-foreground">{{ item.name }}</span>
														<p v-if="item.description" class="truncate text-xs text-muted-foreground">{{ item.description }}</p>
													</div>
												</button>
											</div>
										</ShadCollapsibleContent>
									</div>
								</ShadCollapsible>
							</template>
						</template>
					</template>
					<div v-else class="flex flex-col items-center gap-1 px-3 py-6 text-center">
						<Wrench class="h-6 w-6 text-muted-foreground/40" />
						<p class="font-medium text-foreground">{{ store.getTranslation('chat.tool_selector.no_tools') }}</p>
						<p class="text-xs text-muted-foreground">{{ store.getTranslation('chat.tool_selector.no_tools_hint') }}</p>
					</div>
				</div>

				<div v-if="allToolIds.length || modelStore.enabledTools.length" class="flex items-center gap-1 border-t p-1">
					<button
						v-if="allToolIds.length > 0"
						type="button"
						class="flex-1 rounded-md px-2 py-1.5 whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
						@click="selectAll"
					>
						{{ store.getTranslation('chat.tool_selector.select_all') }}
					</button>
					<button
						v-if="modelStore.enabledTools.length > 0"
						type="button"
						class="flex-1 rounded-md px-2 py-1.5 whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
						@click="clearAll"
					>
						{{ store.getTranslation('chat.tool_selector.clear') }}
					</button>
					<button
						v-if="allToolIds.length > 0"
						type="button"
						class="inline-flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1.5 whitespace-nowrap transition-colors hover:bg-muted"
						:class="isCurrentSelectionDefault ? 'text-primary' : 'text-muted-foreground hover:text-foreground'"
						@click="saveAsDefaults"
					>
						<Bookmark class="size-3 shrink-0" :class="isCurrentSelectionDefault ? 'fill-primary' : ''" />
						{{ store.getTranslation('chat.tool_selector.save_as_defaults') }}
					</button>
				</div>
				<div class="border-t border-border p-1 text-muted-foreground">
					<button
						v-if="accountGroups.length"
						ref="accountsButton"
						type="button"
						class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-muted hover:text-foreground"
						data-testid="tool-picker-accounts"
						@click="switchView(true)"
					>
						<UsersRound class="size-3.5" />
						{{ store.getTranslation('chat.composer.mcp_accounts') }}
						<span class="ml-auto tabular-nums">{{ accountCount }}</span>
						<ChevronRight class="size-3.5" />
					</button>
					<button
						type="button"
						class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-muted hover:text-foreground"
						@click="openMcpManager"
					>
						<Server class="size-3.5" />
						{{ store.getTranslation('mcp.tool_selector.manage') }}
					</button>
				</div>
			</div>
		</ShadPopoverContent>
	</ShadPopover>
</template>

<script setup lang="ts">
import {computed, onMounted, ref, watch} from 'vue';
import {ArrowLeft, Settings2, UsersRound, Bookmark, Check, ChevronRight, Lock, Minus, Search, Server, Wrench, Sparkles, Globe, Code} from 'lucide-vue-next';
import {useMcpConnectionStore} from '~/stores/mcpConnectionStore';
import {useModelStore} from '~/stores/modelStore';
import {usePreferencesStore} from '~/stores/preferencesStore';
import {useMainStore} from '~/stores';
import {cn} from '~/lib/utils';
import type {Tool as ToolItem} from '~/types/tools';

const store = useMainStore();

const props = defineProps<{
	class?: string;
}>();

const modelStore = useModelStore();
const preferencesStore = usePreferencesStore();
const search = ref('');
const open = ref(false);
const mcpStore = useMcpConnectionStore();
const showAccounts = ref(false);
const accountsButton = ref<HTMLButtonElement>();
const backButton = ref<HTMLButtonElement>();

const accountGroups = computed(() => mcpStore.servers
	.map(server => ({server, accounts: mcpStore.connections.filter(account => account.server_id === server.id)}))
	.filter(group => group.accounts.length));
const accountCount = computed(() => {
	const accounts = accountGroups.value.flatMap(group => group.accounts);
	const allowed = accounts.filter(account => !mcpStore.excluded.includes(account.id));
	return `${allowed.length}/${accounts.length}`;
});

async function switchView(accounts: boolean) {
	showAccounts.value = accounts;
	await nextTick();
	(accounts ? backButton : accountsButton).value?.focus();
}

watch(open, isOpen => {
	if (!isOpen) return;
	showAccounts.value = false;
	mcpStore.ensure(true);
});

interface SubItem {
	id: string;
	name: string;
	description?: string;
}

type SelectionState = 'checked' | 'unchecked' | 'indeterminate';

interface Head {
	id: string;
	label: string;
	description?: string;
	sourceKind: string;
	items: SubItem[];
	itemCount: number;
	collapsible: boolean;
	selectedCount: number;
}

const availableTools = computed<ToolItem[]>(() =>
	preferencesStore.userTools.map((tool: any) => ({
		id: tool.id,
		name: tool.name,
		display_name: tool.display_name,
		description: tool.description,
		source_kind: tool.source_kind || 'HTTP',
		mcp_server_id: tool.mcp_server_id ?? null,
		mcp_server_name: tool.mcp_server_name ?? null,
		functions: tool.functions,
	}))
);
const expandedState = ref<Record<string, boolean>>({});

const hasToolSupport = computed(() => modelStore.selectedModel?.capabilities.includes('TOOLS'));

function isExpanded(headId: string): boolean {
	if (search.value) return true;
	return expandedState.value[headId] ?? false;
}

function setExpanded(headId: string, value: boolean) {
	expandedState.value = {...expandedState.value, [headId]: value};
}

const filteredTools = computed<ToolItem[]>(() => {
	if (!search.value) return availableTools.value;
	const query = search.value.toLowerCase();
	return availableTools.value.filter(
		tool =>
			tool.name.toLowerCase().includes(query) ||
			tool.display_name?.toLowerCase().includes(query) ||
			tool.description?.toLowerCase().includes(query) ||
			tool.mcp_server_id?.toLowerCase().includes(query) ||
			(tool.functions ?? []).some(fn => fn.name.toLowerCase().includes(query) || fn.description?.toLowerCase().includes(query))
	);
});

const allToolIds = computed(() => availableTools.value.map(t => t.id));

const sourceMeta: Record<string, {label: string; icon: any}> = {
	BUILTIN: {label: 'Builtin', icon: Sparkles},
	HTTP: {label: 'HTTP', icon: Globe},
	MCP: {label: 'MCP', icon: Server},
	WASM: {label: 'WASM', icon: Code},
};

function serverNameFor(tool: ToolItem): string | undefined {
	if (tool.mcp_server_name) return tool.mcp_server_name;
	if (!tool.mcp_server_id) return undefined;
	return preferencesStore.userMcpServers.find(s => s.id === tool.mcp_server_id)?.name;
}

function selectedCountFor(items: SubItem[]): number {
	return items.filter(item => modelStore.enabledTools.includes(item.id)).length;
}

function buildHeads(tools: ToolItem[]): Head[] {
	const heads: Head[] = [];

	for (const tool of tools) {
		const isMcp = tool.source_kind === 'MCP' && tool.mcp_server_id;
		if (isMcp) {
			const existing = heads.find(h => h.id === `mcp:${tool.mcp_server_id}`);
			const subItem: SubItem = {
				id: tool.id,
				name: tool.display_name || tool.name,
				description: tool.description,
			};
			if (existing) {
				existing.items.push(subItem);
				existing.itemCount = existing.items.length;
			} else {
				const serverName = serverNameFor(tool);
				heads.push({
					id: `mcp:${tool.mcp_server_id}`,
					label: serverName ?? store.getTranslation('chat.tool_selector.unknown_server'),
					description: undefined,
					sourceKind: 'MCP',
					items: [subItem],
					itemCount: 1,
					collapsible: true,
					selectedCount: 0,
				});
			}
		} else {
			heads.push({
				id: `tool:${tool.id}`,
				label: tool.display_name || tool.name,
				description: tool.description,
				sourceKind: tool.source_kind || 'HTTP',
				items: [{id: tool.id, name: tool.display_name || tool.name, description: tool.description}],
				itemCount: tool.functions?.length ?? 1,
				collapsible: false,
				selectedCount: 0,
			});
		}
	}

	for (const head of heads) {
		head.selectedCount = selectedCountFor(head.items);
	}

	return heads;
}

const groupedHeads = computed(() => {
	const heads = buildHeads(filteredTools.value);
	const groups = new Map<string, Head[]>();
	for (const head of heads) {
		const kind = head.sourceKind || 'HTTP';
		if (!groups.has(kind)) groups.set(kind, []);
		groups.get(kind)!.push(head);
	}
	const order = ['BUILTIN', 'MCP', 'HTTP', 'WASM'];
	return order
		.filter(kind => groups.has(kind))
		.map(kind => {
			const meta = sourceMeta[kind] ?? {label: kind, icon: Wrench};
			return {kind, label: meta.label, icon: meta.icon, heads: groups.get(kind)!};
		});
});

function headSelectionState(head: Head): SelectionState {
	if (head.selectedCount === 0) return 'unchecked';
	if (head.selectedCount === head.items.length) return 'checked';
	return 'indeterminate';
}

function isSelected(toolId: string): boolean {
	return modelStore.enabledTools.includes(toolId);
}

function toggleTool(toolId: string) {
	modelStore.toggleTool(toolId);
}

function toggleHead(head: Head) {
	const allSelected = head.selectedCount === head.items.length;
	for (const item of head.items) {
		const selected = isSelected(item.id);
		if (allSelected && selected) modelStore.toggleTool(item.id);
		else if (!allSelected && !selected) modelStore.toggleTool(item.id);
	}
}

function selectAll() {
	for (const id of allToolIds.value) {
		if (!isSelected(id)) modelStore.toggleTool(id);
	}
}

function clearAll() {
	for (const id of availableTools.value.map(t => t.id)) {
		if (isSelected(id)) modelStore.toggleTool(id);
	}
}

function openMcpManager() {
	open.value = false;
	preferencesStore.mcpManagerOpen = true;
}

const isCurrentSelectionDefault = computed(() => {
	const defaults = store.preferences?.default_tools ?? [];
	const current = modelStore.enabledTools;
	if (defaults.length !== current.length) return false;
	return current.every(id => defaults.includes(id));
});

async function saveAsDefaults() {
	await preferencesStore.updatePreferences({default_tools: [...modelStore.enabledTools]});
}

watch(
	() => preferencesStore.mcpManagerOpen,
	(isOpen, wasOpen) => {
		if (wasOpen && !isOpen) preferencesStore.ensureTools();
	}
);

onMounted(() => preferencesStore.ensureTools());
</script>
