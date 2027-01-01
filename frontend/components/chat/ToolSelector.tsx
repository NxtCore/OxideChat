import {View, Text, Scroll} from 'nsh';
import {each, Dynamic} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlButton, HtmlLabel, HtmlDiv} from '../../ui/html';
import {
	PopupRoom,
	ShadPopover,
	ShadPopoverTrigger,
	ShadPopoverContent,
	ShadSwitch,
	ShadInput,
	ShadCollapsible,
	ShadCollapsibleTrigger,
	ShadCollapsibleContent,
} from '../../ui';
import {computed, onMounted, ref, watch} from '../../lib/vue';
import {ArrowLeft, Settings2, UsersRound, Bookmark, Check, ChevronRight, Lock, Minus, Search, Server, Wrench, Sparkles, Globe, Code, FileText} from '../../lib/icons';
import {useMcpConnectionStore} from '../../stores/mcpConnectionStore';
import {useModelStore} from '../../stores/modelStore';
import {usePreferencesStore} from '../../stores/preferencesStore';
import {useMainStore} from '../../stores';
import {cn} from '../../lib/utils';
import {office} from '../../lib/office';
import type {Tool as ToolItem} from '../../../legacy/types/tools';
import {nextTick} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

interface SubItem {
	id: string;
	name: string;
	description?: string;
	/** The server adds this tool on its own, so it shows whether the model has it and cannot be changed. */
	locked?: boolean;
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

export default function ChatToolSelector(
	props: {
		class?: string;
	} & ComponentProps
) {
	const store = useMainStore();

	const modelStore = useModelStore();
	const preferencesStore = usePreferencesStore();
	const search = ref('');
	const open = ref(false);
	const mcpStore = useMcpConnectionStore();
	const showAccounts = ref(false);
	const accountsButton = ref<HTMLButtonElement>();
	const backButton = ref<HTMLButtonElement>();

	const accountGroups = computed(() =>
		mcpStore.servers
			.map(server => ({server, accounts: mcpStore.connections.filter(account => account.server_id === server.id)}))
			.filter(group => group.accounts.length)
	);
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

	/** A model that lists no capabilities still gets the document tools. */
	const hasToolSupport = computed(() => {
		const capabilities = modelStore.selectedModel?.capabilities ?? [];
		return capabilities.includes('TOOLS') || (!!office() && capabilities.length === 0);
	});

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

	function isOfficeToolOn(name: string) {
		return hasToolSupport.value && !preferencesStore.officeToolsOff.includes(name);
	}

	const officeHeads = computed<Head[]>(() => {
		const app = office()?.app;
		const query = search.value.toLowerCase();
		const tools = preferencesStore.officeTools.filter(tool => `${tool.name}\n${tool.display_name}\n${tool.description}`.toLowerCase().includes(query));
		if (!app || !tools.length) return [];
		return [
			{
				id: `office:${app}`,
				label: store.getTranslation(`chat.tool_selector.office.${app}`),
				description: hasToolSupport.value ? store.getTranslation('chat.tool_selector.office.reading_always_on') : undefined,
				sourceKind: 'OFFICE',
				items: tools.map(tool => ({id: tool.name, name: tool.display_name, description: tool.description, locked: !tool.optional || !hasToolSupport.value})),
				itemCount: tools.length,
				collapsible: true,
				selectedCount: tools.filter(tool => isOfficeToolOn(tool.name)).length,
			},
		];
	});

	const activeCount = computed(() => modelStore.enabledTools.length + preferencesStore.officeTools.filter(tool => isOfficeToolOn(tool.name)).length);

	const allToolIds = computed(() => availableTools.value.map(t => t.id));

	const sourceMeta: Record<string, {label: string; icon: any}> = {
		OFFICE: {label: 'Microsoft 365', icon: FileText},
		BUILTIN: {
			get label() {
				return store.getTranslation('settings.tools.source_builtin');
			},
			icon: Sparkles,
		},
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
		const heads = [...officeHeads.value, ...buildHeads(filteredTools.value)];
		const groups = new Map<string, Head[]>();
		for (const head of heads) {
			const kind = head.sourceKind || 'HTTP';
			if (!groups.has(kind)) groups.set(kind, []);
			groups.get(kind)!.push(head);
		}
		const order = ['OFFICE', 'BUILTIN', 'MCP', 'HTTP', 'WASM'];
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

	function isItemSelected(head: Head, item: SubItem): boolean {
		return head.sourceKind === 'OFFICE' ? isOfficeToolOn(item.id) : isSelected(item.id);
	}

	function isHeadLocked(head: Head): boolean {
		return head.items.every(item => item.locked);
	}

	function toggleTool(toolId: string) {
		modelStore.toggleTool(toolId);
	}

	function toggleItem(head: Head, item: SubItem) {
		if (head.sourceKind === 'OFFICE') preferencesStore.toggleOfficeTool(item.id);
		else toggleTool(item.id);
	}

	function toggleHead(head: Head) {
		const allSelected = head.selectedCount === head.items.length;
		for (const item of head.items) {
			if (!item.locked && isItemSelected(head, item) === allSelected) toggleItem(head, item);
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

	return (
		<ShadPopover
			open={open.value}
			onUpdateOpen={($value: any) => {
				open.value = $value;
			}}
		>
			<ShadPopoverTrigger asChild>
				<HtmlButton
					class={cx(
						cn(
							'inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors hover:bg-muted',
							activeCount.value > 0 ? 'text-primary' : 'text-muted-foreground',
							props.class
						)
					)}
					type='button'
					testID='tool-selector'
					accessibilityLabel={store.getTranslation('chat.tool_selector.title')}
				>
					<Wrench class='h-4 w-4' />
					<If when={activeCount.value > 0}>
						<Text class='shrink min-w-auto'>{activeCount.value}</Text>
					</If>
				</HtmlButton>
			</ShadPopoverTrigger>
			<ShadPopoverContent class='w-80 max-w-[calc(100vw-1rem)] overflow-hidden p-0 text-xs' align='start' testID='tool-picker'>
				<If
					when={showAccounts.value}
					else={
						<PopupRoom>
							{(room: () => number | undefined) => (
								<Scroll keyboardShouldPersistTaps='handled' style={{maxHeight: room()}} contentClass='flex flex-col'>
									<View class='shrink block border-b border-border p-2'>
										<View class='flex items-center justify-between px-1 pb-1.5'>
											<Text class='shrink min-w-auto font-semibold text-foreground'>{store.getTranslation('chat.tool_selector.title')}</Text>
											<If when={activeCount.value > 0}>
												<Text class='shrink min-w-auto text-xs tabular-nums text-muted-foreground'>
													{store.getTranslation('chat.tool_selector.count', {count: activeCount.value})}
												</Text>
											</If>
										</View>
										<If when={modelStore.selectedModel?.preset?.tools_locked}>
											<View
												class='mx-1 mb-2 flex items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1.5 text-xs text-primary'
												testID='tools-locked-notice'
												web={{element: 'p'}}
											>
												<Lock class='h-3.5 w-3.5 shrink-0' />
												<Text class='shrink min-w-auto'>
													{store.getTranslation('presets.tools_locked', {preset: modelStore.selectedModel.preset.name})}
												</Text>
											</View>
										</If>
										<View class='block relative'>
											<Search class='pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground' />
											<ShadInput
												class='h-8 rounded-md border-border bg-background pl-7 pr-2 text-xs md:text-xs'
												modelValue={search.value}
												onUpdateModelValue={($value: any) => {
													search.value = $value;
												}}
												type='text'
												accessibilityLabel={store.getTranslation('chat.tool_selector.search_tools')}
												placeholder={store.getTranslation('chat.tool_selector.search_tools')}
											/>
										</View>
										<If when={!hasToolSupport.value}>
											<Text class='px-1 pt-2 text-xs text-warning' web={{element: 'p'}}>
												{store.getTranslation(`chat.tool_selector.${office() ? 'office.' : ''}no_tool_support`)}
											</Text>
										</If>
									</View>
									<Scroll keyboardShouldPersistTaps='handled' class='shrink max-h-72' contentClass='block p-1'>
										<If
											when={groupedHeads.value.length > 0}
											else={
												<View class='flex flex-col items-center gap-1 px-3 py-6 text-center'>
													<Wrench class='h-6 w-6 text-muted-foreground/40' />
													<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
														{store.getTranslation('chat.tool_selector.no_tools')}
													</Text>
													<Text class='shrink text-xs text-muted-foreground' web={{element: 'p'}}>
														{store.getTranslation('chat.tool_selector.no_tools_hint')}
													</Text>
												</View>
											}
										>
											<Each of={each(groupedHeads.value)} key={group => group.kind}>
												{group => (
													<>
														<View class='flex items-center gap-1.5 px-2 py-1.5'>
															<Dynamic class='size-3 text-muted-foreground' is={group().icon} />
															<Text class={cx('shrink min-w-auto text-[10px] font-semibold tracking-wide text-muted-foreground uppercase')}>
																{group().label}
															</Text>
															<Text class='shrink min-w-auto ml-auto text-[10px] text-muted-foreground'>{group().heads.length}</Text>
														</View>
														<Each of={each(group().heads)} key={head => head.id}>
															{head => (
																<If
																	when={!head().collapsible}
																	else={
																		<ShadCollapsible
																			open={isExpanded(head().id)}
																			onUpdateOpen={val => setExpanded(head().id, val)}
																			asChild
																		>
																			<HtmlDiv class='rounded-md transition-colors hover:bg-muted/50'>
																				<View class='flex items-center gap-2 px-2 py-1.5'>
																					<HtmlButton
																						disabled={isHeadLocked(head())}
																						class='inline-flex size-6 min-h-6 min-w-6 shrink-0 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
																						type='button'
																						role='checkbox'
																						accessibilityLabel={
																							isHeadLocked(head())
																								? head().label
																								: `${store.getTranslation('chat.tool_selector.select_all')} ${head().label}`
																						}
																						onClick={() => {
																							toggleHead(head());
																						}}
																						accessibilityState={{
																							checked:
																								headSelectionState(head()) === 'indeterminate'
																									? 'mixed'
																									: headSelectionState(head()) === 'checked',
																						}}
																					>
																						<View
																							class={cx(
																								'border-border shrink flex h-4 w-4 items-center justify-center rounded border transition-colors',
																								headSelectionState(head()) === 'unchecked'
																									? 'border-input bg-background'
																									: 'border-primary bg-primary text-primary-foreground',
																								isHeadLocked(head()) ? 'opacity-50' : ''
																							)}
																						>
																							<If
																								when={headSelectionState(head()) === 'checked'}
																								else={
																									<If when={headSelectionState(head()) === 'indeterminate'}>
																										<Minus class='h-3 w-3' />
																									</If>
																								}
																							>
																								<Check class='h-3 w-3' />
																							</If>
																						</View>
																					</HtmlButton>
																					<ShadCollapsibleTrigger asChild>
																						<HtmlButton
																							class='flex min-w-0 flex-1 items-center gap-1.5 text-left'
																							type='button'
																							testID={`tool-head-${head().id}`}
																						>
																							<ChevronRight
																								class={cx(
																									'h-3 w-3 shrink-0 text-muted-foreground transition-transform',
																									isExpanded(head().id) ? 'rotate-90' : ''
																								)}
																							/>
																							<View class='block min-w-0 flex-1'>
																								<View class='flex items-center justify-between gap-2'>
																									<Text class='shrink truncate font-medium text-foreground'>
																										{head().label}
																									</Text>
																									<Text class='min-w-auto shrink-0 text-xs tabular-nums text-muted-foreground'>
																										{head().selectedCount}
																										{'/'}
																										{head().items.length}
																									</Text>
																								</View>
																								<If when={head().description}>
																									<Text class='truncate text-muted-foreground' web={{element: 'p'}}>
																										{head().description}
																									</Text>
																								</If>
																							</View>
																						</HtmlButton>
																					</ShadCollapsibleTrigger>
																				</View>
																				<ShadCollapsibleContent>
																					<View class='block ml-6 border-l border-border pb-1 pl-1'>
																						<Each of={each(head().items)} key={item => item.id}>
																							{item => (
																								<HtmlButton
																									class={cx(
																										'group flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
																										item().locked ? '' : 'hover:bg-muted'
																									)}
																									type='button'
																									role='checkbox'
																									testID={`tool-item-${item().id}`}
																									disabled={item().locked}
																									onClick={() => {
																										toggleItem(head(), item());
																									}}
																									accessibilityState={{
																										checked: isItemSelected(head(), item()),
																										disabled: item().locked,
																									}}
																								>
																									<View
																										class={cx(
																											'border-border mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
																											isItemSelected(head(), item())
																												? 'border-primary bg-primary text-primary-foreground'
																												: 'border-input bg-background',
																											isHeadLocked(head()) ? 'opacity-50' : ''
																										)}
																									>
																										<If when={isItemSelected(head(), item())}>
																											<Check class='h-3 w-3' />
																										</If>
																									</View>
																									<View class='block min-w-0 flex-1'>
																										<Text class='block truncate font-medium text-foreground'>
																											{item().name}
																										</Text>
																										<If when={item().description}>
																											<Text
																												class='truncate text-xs text-muted-foreground'
																												web={{element: 'p'}}
																											>
																												{item().description}
																											</Text>
																										</If>
																									</View>
																								</HtmlButton>
																							)}
																						</Each>
																					</View>
																				</ShadCollapsibleContent>
																			</HtmlDiv>
																		</ShadCollapsible>
																	}
																>
																	<HtmlButton
																		class='group flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
																		type='button'
																		role='checkbox'
																		onClick={() => {
																			toggleTool(head().items[0].id);
																		}}
																		accessibilityState={{checked: isSelected(head().items[0].id)}}
																	>
																		<View
																			class={cx(
																				'border-border mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
																				isSelected(head().items[0].id)
																					? 'border-primary bg-primary text-primary-foreground'
																					: 'border-input bg-background'
																			)}
																		>
																			<If when={isSelected(head().items[0].id)}>
																				<Check class='h-3 w-3' />
																			</If>
																		</View>
																		<View class='block min-w-0 flex-1'>
																			<View class='flex items-center justify-between gap-2'>
																				<Text class='shrink truncate font-medium text-foreground'>{head().label}</Text>
																				<If when={head().itemCount > 1}>
																					<Text class='min-w-auto shrink-0 text-xs tabular-nums text-muted-foreground'>
																						{head().itemCount}
																					</Text>
																				</If>
																			</View>
																			<If when={head().description}>
																				<Text class='truncate text-[11px] text-muted-foreground' web={{element: 'p'}}>
																					{head().description}
																				</Text>
																			</If>
																		</View>
																	</HtmlButton>
																</If>
															)}
														</Each>
													</>
												)}
											</Each>
										</If>
									</Scroll>
									<If when={allToolIds.value.length || modelStore.enabledTools.length}>
										<View class='border-border shrink flex items-center gap-1 border-t p-1'>
											<If when={allToolIds.value.length > 0}>
												<HtmlButton
													class='min-w-auto flex-1 rounded-md px-2 py-1.5 whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'
													type='button'
													onClick={selectAll}
												>
													<Text>{store.getTranslation('chat.tool_selector.select_all')}</Text>
												</HtmlButton>
											</If>
											<If when={modelStore.enabledTools.length > 0}>
												<HtmlButton
													class='min-w-auto flex-1 rounded-md px-2 py-1.5 whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'
													type='button'
													onClick={clearAll}
												>
													<Text>{store.getTranslation('chat.tool_selector.clear')}</Text>
												</HtmlButton>
											</If>
											<If when={allToolIds.value.length > 0 && !office()}>
												<HtmlButton
													class={cx(
														'min-w-auto inline-flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1.5 whitespace-nowrap transition-colors hover:bg-muted',
														isCurrentSelectionDefault.value ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
													)}
													type='button'
													onClick={saveAsDefaults}
												>
													<Bookmark class={cx('size-3 shrink-0', isCurrentSelectionDefault.value ? 'fill-primary' : '')} />
													<Text class='shrink min-w-auto'>{store.getTranslation('chat.tool_selector.save_as_defaults')}</Text>
												</HtmlButton>
											</If>
										</View>
									</If>
									<View class='shrink block border-t border-border p-1 text-muted-foreground'>
										<If when={accountGroups.value.length}>
											<HtmlButton
												class='flex w-full items-center gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-muted hover:text-foreground'
												ref={(el: any) => {
													accountsButton.value = dom(el);
												}}
												type='button'
												testID='tool-picker-accounts'
												onClick={() => {
													switchView(true);
												}}
											>
												<UsersRound class='size-3.5' />
												<Text class='shrink min-w-auto'>{store.getTranslation('chat.composer.mcp_accounts')}</Text>
												<Text class='shrink min-w-auto ml-auto tabular-nums'>{accountCount.value}</Text>
												<ChevronRight class='size-3.5' />
											</HtmlButton>
										</If>
										<HtmlButton
											class='flex w-full items-center gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-muted hover:text-foreground'
											type='button'
											onClick={openMcpManager}
										>
											<Server class='size-3.5' />
											<Text class='shrink min-w-auto'>{store.getTranslation('mcp.tool_selector.manage')}</Text>
										</HtmlButton>
									</View>
								</Scroll>
							)}
						</PopupRoom>
					}
				>
					<PopupRoom>
						{(room: () => number | undefined) => (
							<View class='flex flex-col' style={{maxHeight: room()}} testID='composer-mcp-accounts'>
								<View class='border-border shrink flex items-center gap-2 border-b p-2'>
									<HtmlButton
										class='grid size-8 shrink-0 place-items-center rounded-md hover:bg-muted'
										ref={(el: any) => {
											backButton.value = dom(el);
										}}
										type='button'
										accessibilityLabel={store.getTranslation('settings.back')}
										onClick={() => {
											switchView(false);
										}}
									>
										<ArrowLeft class='size-4' />
									</HtmlButton>
									<View class='min-w-auto block flex-1'>
										<Text class='font-semibold' web={{element: 'p'}}>
											{store.getTranslation('chat.composer.mcp_accounts')}
										</Text>
										<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('mcp.accounts.chat')}
										</Text>
									</View>
									<Text class='shrink min-w-auto pr-1 text-xs tabular-nums text-muted-foreground'>{accountCount.value}</Text>
								</View>
								<Scroll keyboardShouldPersistTaps='handled' class={cx('shrink max-h-80 overscroll-contain')} contentClass='block px-1'>
									<Each of={each(accountGroups.value)} key={group => group.server.id}>
										{group => (
											<View class='border-b border-border last:border-b-0 block py-1.5' web={{element: 'section'}}>
												<View
													class='flex items-center gap-1.5 px-2 pb-1 text-xs font-medium text-muted-foreground'
													role='header'
													accessibilityLevel={3}
												>
													<Server class='size-3.5 shrink-0' />
													<Text class={cx('shrink min-w-auto wrap-anywhere')}>{group().server.name}</Text>
												</View>
												<Each of={each(group().accounts)} key={account => account.id}>
													{account => (
														<HtmlLabel
															class='flex min-h-9 cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5 hover:bg-muted'
															testID={`composer-mcp-account-${account().label}`}
														>
															<View class='shrink block min-w-0'>
																<Text class={cx('block font-medium wrap-anywhere')}>{account().label}</Text>
																<If when={account().account}>
																	<Text class='block truncate text-xs text-muted-foreground' accessibilityHint={account().account}>
																		{account().account}
																	</Text>
																</If>
																<If when={account().needs_reconnect}>
																	<Text class='block text-xs text-destructive'>
																		{store.getTranslation('mcp.accounts.needs_reconnect')}
																	</Text>
																</If>
															</View>
															<ShadSwitch
																modelValue={!mcpStore.excluded.includes(account().id)}
																accessibilityLabel={`${group().server.name} · ${account().label}`}
																onUpdateModelValue={() => {
																	mcpStore.toggle(account().id);
																}}
															/>
														</HtmlLabel>
													)}
												</Each>
											</View>
										)}
									</Each>
								</Scroll>
								<View class='border-border shrink block border-t p-1'>
									<HtmlButton
										class='flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted'
										type='button'
										testID='composer-manage-accounts'
										onClick={openMcpManager}
									>
										<Settings2 class='size-3.5 text-muted-foreground' />
										<Text class='shrink min-w-auto'>{store.getTranslation('mcp.accounts.manage')}</Text>
									</HtmlButton>
								</View>
							</View>
						)}
					</PopupRoom>
				</If>
			</ShadPopoverContent>
		</ShadPopover>
	);
}
