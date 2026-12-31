import {View, Text} from 'nsh';
import {each, Dynamic} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {attributes} from '../../../lib/page-parts';
import SettingsPage from '../../../components/settings/SettingsPage';
import ConfigFileBadge from '../../../components/settings/ConfigFileBadge';
import SettingsListSkeleton from '../../../components/settings/ListSkeleton';
import SettingsToolsMcpGroups from '../../../components/settings/tools/McpGroups';
import SettingsToolsEditDialog from '../../../components/settings/tools/EditDialog';
import SettingsToolsSettingsDialog from '../../../components/settings/tools/SettingsDialog';
import {ShadButton, ShadSwitch} from '../../../ui';
import {Plus, Settings2, Wrench, Globe, Code, Server, Sparkles, Key, Play, Library} from '../../../lib/icons';
import ToolTestDialog from '../../../components/settings/ToolTestDialog';
import McpManagerDialog from '../../../components/mcp/McpManagerDialog';
import McpServerEditDialog from '../../../components/mcp/McpServerEditDialog';
import {useMainStore} from '../../../stores';
import {ADMIN_RAG_VIEW, ADMIN_TOOLS_VIEW} from '../../../../legacy/types/generated/permissions';
import {KNOWLEDGE_TOOL_NAME} from '../../../composables/useBuiltinToolTemplates';
import type {Tool} from '../../../../legacy/types/tools';
import {useBuiltinToolTemplates} from '../../../composables/useBuiltinToolTemplates';
import {ref, computed, watch} from '../../../lib/vue';
import {mcpServer} from '../../../composables/api/mcp';
import {adminTools, saveAdminTool} from '../../../composables/api/tools';
import {navigateTo} from '../../../lib/nuxt';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.tools', titleFallback: 'Tools'};

export default function PagesSettingsToolsIndex(props: ComponentProps) {
	const store = useMainStore();
	const builtinToolTemplates = useBuiltinToolTemplates();

	const loading = ref(true);
	const saving = ref(false);
	const tools = ref<Tool[]>([]);
	const mcpManagerOpen = ref(false);
	const mcpServerEditOpen = ref(false);
	const editingMcpServer = ref<any | null>(null);
	const dialogOpen = ref(false);
	const settingsDialogOpen = ref(false);
	const editingTool = ref<Tool | null>(null);
	const settingsTool = ref<Tool | null>(null);
	const testDialogOpen = ref(false);
	const testingTool = ref<Tool | null>(null);

	const sourceIcons: Record<string, any> = {BUILTIN: Sparkles, HTTP: Globe, WASM: Code, MCP: Server};

	const mcpServerGroups = computed(() => {
		const groups = new Map<string, {server_id: string; server_name: string; tools: Tool[]}>();
		for (const tool of tools.value) {
			if (!tool.mcp_server_id) continue;
			const group = groups.get(tool.mcp_server_id) ?? {server_id: tool.mcp_server_id, server_name: tool.mcp_server_name || tool.mcp_server_id, tools: []};
			group.tools.push(tool);
			groups.set(tool.mcp_server_id, group);
		}
		return Array.from(groups.values());
	});

	const displayTools = computed(() => {
		const result: any[] = tools.value.filter(t => !t.mcp_server_id);

		for (const template of builtinToolTemplates.value) {
			if (!tools.value.some(t => t.name === template.name)) {
				result.push({
					...template,
					id: `template_${template.name}`,
					input_schema: template.functions[0]?.input_schema || {},
					is_enabled: false,
					is_template: true,
				});
			}
		}

		return result;
	});

	async function openMcpServerEdit(serverId: string) {
		try {
			editingMcpServer.value = await mcpServer(serverId);
			mcpServerEditOpen.value = true;
		} catch (e: any) {
			store.toast(store.getTranslation('settings.tools.load_mcp_failed'), {type: 'error'});
		}
	}

	function isKnowledgeTool(tool: Tool) {
		return tool.source_kind === 'BUILTIN' && tool.name === KNOWLEDGE_TOOL_NAME;
	}

	function getToolIcon(sourceKind: string) {
		return sourceIcons[sourceKind] || Wrench;
	}

	function getSourceBadgeClass(sourceKind: string) {
		switch (sourceKind) {
			case 'BUILTIN':
				return 'bg-primary/10 text-primary';
			case 'HTTP':
				return 'bg-accent text-accent-foreground';
			case 'WASM':
				return 'bg-warning/10 text-warning';
			case 'MCP':
				return 'bg-success/10 text-success';
			default:
				return 'bg-muted text-muted-foreground';
		}
	}

	async function loadTools() {
		loading.value = true;
		try {
			const result = await adminTools();
			if (Array.isArray(result)) {
				tools.value = result.map((t: any) => ({
					...t,
					mcp_server_id: t.mcp_server_id ?? null,
					mcp_server_name: t.mcp_server_name ?? null,
				}));
			}
		} catch (e: any) {
			console.error('Failed to load tools:', e);
		} finally {
			loading.value = false;
		}
	}

	function openCreateDialog() {
		editingTool.value = null;
		dialogOpen.value = true;
	}

	function openEditDialog(tool: Tool) {
		editingTool.value = tool;
		dialogOpen.value = true;
	}

	function openSettingsDialog(tool: Tool) {
		settingsTool.value = tool;
		settingsDialogOpen.value = true;
	}

	async function configureTemplate(template: any) {
		try {
			saving.value = true;
			const body = {
				name: template.name,
				display_name: template.display_name,
				description: template.description,
				source_kind: template.source_kind,
				source_config: template.source_config,
				functions: template.functions.map((f: any) => ({
					name: f.name,
					description: f.description,
					input_schema: f.input_schema,
					entrypoint: f.entrypoint,
				})),
				settings_schema: template.settings_schema,
				is_enabled: true,
				can_test: template.can_test ?? true,
			};

			const created = (await saveAdminTool(undefined, body)) as Tool;
			if (isKnowledgeTool(created) && store.base) store.base.rag = {enabled: true};
			store.toast(store.getTranslation(isKnowledgeTool(created) ? 'settings.tools.knowledge.added' : 'settings.tools.added'), {type: 'success'});
			await loadTools();

			if (created.settings_schema) {
				const tool = tools.value.find(t => t.id === created.id);
				if (tool) {
					openSettingsDialog(tool);
				}
			}
		} catch (e: any) {
			store.toast(store.getTranslation('settings.tools.create_failed'), {type: 'error', description: e.message});
		} finally {
			saving.value = false;
		}
	}

	async function toggleTool(tool: Tool, enabled: boolean) {
		try {
			await saveAdminTool(tool.id, {is_enabled: enabled});
			tool.is_enabled = enabled;
			if (isKnowledgeTool(tool) && store.base) store.base.rag = {enabled};
		} catch (e: any) {
			store.toast(store.getTranslation('settings.tools.toggle_failed'), {type: 'error'});
		}
	}

	function testTool(tool: Tool) {
		testingTool.value = tool;
		testDialogOpen.value = true;
	}

	const stopUserWatch = watch(
		() => store.auth.user,
		user => {
			if (!user) return;
			queueMicrotask(() => stopUserWatch());
			if (store.hasPermission(ADMIN_TOOLS_VIEW)) loadTools();
			else if (store.hasPermission(ADMIN_RAG_VIEW)) navigateTo('/settings/tools/knowledge', {replace: true});
			else navigateTo('/settings', {replace: true});
		},
		{immediate: true}
	);

	return (
		<SettingsPage
			title={store.getTranslation('settings.tools.title')}
			description={store.getTranslation('settings.tools.page_description')}
			actionsSlot={() => (
				<>
					<ShadButton
						class='gap-2'
						variant='outline'
						size='sm'
						onClick={() => {
							mcpManagerOpen.value = true;
						}}
					>
						<Server class='h-4 w-4' />
						<Text class='shrink min-w-auto'>{store.getTranslation('sidebar.manage_mcp')}</Text>
					</ShadButton>
					<ShadButton class='gap-2' variant='default' size='sm' onClick={openCreateDialog}>
						<Plus class='h-4 w-4' />
						<Text class='shrink min-w-auto'>{store.getTranslation('settings.tools.add')}</Text>
					</ShadButton>
				</>
			)}
		>
			<McpManagerDialog
				open={mcpManagerOpen.value}
				onUpdateOpen={($value: any) => {
					mcpManagerOpen.value = $value;
				}}
				admin={true}
				onChanged={loadTools}
			/>
			<McpServerEditDialog
				open={mcpServerEditOpen.value}
				onUpdateOpen={($value: any) => {
					mcpServerEditOpen.value = $value;
				}}
				server={editingMcpServer.value}
				admin={true}
				onChanged={loadTools}
			/>
			<If
				when={loading.value}
				else={
					<View class='block space-y-4'>
						<If
							when={mcpServerGroups.value.length > 0}
							else={
								<If when={displayTools.value.length === 0 && mcpServerGroups.value.length === 0}>
									<View class='block rounded-lg border border-dashed border-border bg-muted/20 p-12 text-center'>
										<Text>
											<Wrench class='h-12 w-12 mx-auto text-muted-foreground/50 mb-4' />
										</Text>
										<Text class='text-lg font-medium text-foreground mb-2' role='header' accessibilityLevel={3}>
											{store.getTranslation('settings.tools.no_tools')}
										</Text>
										<Text class='text-sm text-muted-foreground mb-4' web={{element: 'p'}}>
											{store.getTranslation('settings.tools.no_tools_description')}
										</Text>
										<Text>
											<ShadButton class='gap-2' variant='outline' size='sm' onClick={openCreateDialog}>
												<Plus class='h-4 w-4' />
												<Text class='shrink min-w-auto'>{store.getTranslation('settings.tools.create_first')}</Text>
											</ShadButton>
										</Text>
									</View>
								</If>
							}
						>
							<SettingsToolsMcpGroups groups={mcpServerGroups.value} onEdit={openMcpServerEdit} onToggle={toggleTool} />
						</If>
						<If when={displayTools.value.length > 0}>
							<View class='block space-y-3'>
								<Each of={each(displayTools.value)} key={tool => tool.id}>
									{tool => (
										<View
											testID='tool-row'
											{...attributes({'data-name': tool().name})}
											class={cx(
												'border-border block rounded-lg border p-4 transition-all',
												tool().is_template
													? 'border-dashed border-primary/30 bg-primary/5 hover:border-primary/50'
													: 'border-border bg-card hover:border-border/80'
											)}
										>
											<View class='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4'>
												<View class='shrink flex items-center gap-4 min-w-0'>
													<View
														class={cx(
															'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg',
															tool().is_template ? 'bg-primary/20' : 'bg-primary/10'
														)}
													>
														<Dynamic class='h-5 w-5 text-primary' is={getToolIcon(tool().source_kind)} />
													</View>
													<View class='shrink block min-w-0'>
														<View class='flex flex-wrap items-center gap-x-2 gap-y-1'>
															<Text class='shrink min-w-auto font-medium text-foreground' role='header' accessibilityLevel={3}>
																{tool().display_name || tool().name}
															</Text>
															<View
																class={cx(
																	'shrink min-w-auto inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
																	getSourceBadgeClass(tool().source_kind)
																)}
															>
																<Text class='shrink min-w-auto'>{tool().source_kind}</Text>
															</View>
															<If
																when={tool().is_template}
																else={
																	<If when={tool().has_user_settings}>
																		<View class='shrink min-w-auto inline-flex items-center rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success'>
																			<Text class='shrink min-w-auto'>{store.getTranslation('settings.tools.configured')}</Text>
																		</View>
																	</If>
																}
															>
																<View class='shrink min-w-auto inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary'>
																	<Text class='shrink min-w-auto'>{store.getTranslation('settings.tools.template')}</Text>
																</View>
															</If>
															<If when={tool().managed_by_config_file}>
																<ConfigFileBadge />
															</If>
														</View>
														<Text class='text-sm text-muted-foreground truncate' web={{element: 'p'}}>
															{tool().description || store.getTranslation('settings.tools.no_description')}
														</Text>
													</View>
												</View>
												<View class='shrink-0 flex items-center gap-2 pl-14 sm:pl-0'>
													<If
														when={tool().is_template}
														else={
															<>
																<If when={tool().settings_schema}>
																	<ShadButton
																		class='gap-2'
																		variant='outline'
																		size='sm'
																		testID={`tool-settings-${tool().id}`}
																		onClick={() => {
																			openSettingsDialog(tool());
																		}}
																	>
																		<Key class='h-4 w-4' />
																	</ShadButton>
																</If>
																<ShadButton
																	class='gap-2'
																	variant='outline'
																	size='sm'
																	testID='tool-edit'
																	onClick={() => {
																		openEditDialog(tool());
																	}}
																>
																	<Settings2 class='h-4 w-4' />
																</ShadButton>
																<If
																	when={isKnowledgeTool(tool()) && store.hasPermission(ADMIN_RAG_VIEW)}
																	else={
																		<If when={tool().can_test}>
																			<ShadButton
																				class='gap-2'
																				variant='outline'
																				size='sm'
																				onClick={() => {
																					testTool(tool());
																				}}
																			>
																				<Play class='h-4 w-4' />
																			</ShadButton>
																		</If>
																	}
																>
																	<ShadButton
																		class='gap-2'
																		variant='outline'
																		size='sm'
																		accessibilityHint={store.getTranslation('settings.tabs.knowledge_setup')}
																		testID='tool-knowledge-setup'
																		onClick={() => {
																			navigateTo('/settings/tools/knowledge');
																		}}
																	>
																		<Library class='h-4 w-4' />
																	</ShadButton>
																</If>
																<ShadSwitch
																	modelValue={tool().is_enabled}
																	disabled={tool().managed_by_config_file}
																	onUpdateModelValue={(val: boolean) => toggleTool(tool(), val)}
																/>
															</>
														}
													>
														<ShadButton
															class='gap-2'
															variant='default'
															size='sm'
															onClick={() => {
																configureTemplate(tool());
															}}
														>
															<Plus class='h-4 w-4' />
															<Text class='shrink min-w-auto'>{store.getTranslation('settings.tools.configure')}</Text>
														</ShadButton>
													</If>
												</View>
											</View>
										</View>
									)}
								</Each>
							</View>
						</If>
					</View>
				}
			>
				<SettingsListSkeleton rows={5} />
			</If>
			<SettingsToolsEditDialog
				open={dialogOpen.value}
				onUpdateOpen={($value: any) => {
					dialogOpen.value = $value;
				}}
				tool={editingTool.value}
				onSaved={loadTools}
			/>
			<SettingsToolsSettingsDialog
				open={settingsDialogOpen.value}
				onUpdateOpen={($value: any) => {
					settingsDialogOpen.value = $value;
				}}
				tool={settingsTool.value}
				onSaved={loadTools}
			/>
			<ToolTestDialog
				open={testDialogOpen.value}
				onUpdateOpen={($value: any) => {
					testDialogOpen.value = $value;
				}}
				tool={testingTool.value}
			/>
		</SettingsPage>
	);
}
