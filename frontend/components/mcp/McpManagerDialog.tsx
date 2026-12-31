import {View, Text} from 'nsh';
import {useEmit, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {attributes} from '../../lib/page-parts';
import {DisabledArea, HtmlLabel, HtmlDetails, HtmlSummary} from '../../ui/html';
import {
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
	ShadTabsContent,
	ShadBadge,
	ShadSwitch,
	ShadButton,
	ShadInput,
} from '../../ui';
import {ref, reactive, computed, watch} from '../../lib/vue';
import {Activity, Check, Loader2, Pencil, Trash2, Plus, RefreshCw} from '../../lib/icons';
import HeaderEditor from '../settings/HeaderEditor';
import McpAccounts from './McpAccounts';
import McpOAuthFields from './McpOAuthFields';
import ConfigFileBadge from '../settings/ConfigFileBadge';
import ConfigFileNotice from '../settings/ConfigFileNotice';
import {mcpErrorMessage, oauthFormFrom, withOAuth} from '../../utils/mcp';
import {useMainStore} from '../../stores';
import {useMcpConnectionStore} from '../../stores/mcpConnectionStore';
import {usePreferencesStore} from '../../stores/preferencesStore';
import type {McpServer} from '../../../legacy/types/chat';
import {isLocalMcpUrl, localMcpRequest} from '../../../legacy/utils/localMcp';
import {mcpServers, saveMcpServer, syncMcpTools, discoverMcpServer, checkMcpHealth, deleteMcpServer} from '../../composables/api/mcp';
import type {ComponentProps} from '../../lib/vue';

export default function McpManagerDialog(props: {open: boolean; admin?: boolean} & ComponentProps) {
	const emit = useEmit(props);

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
	const managed = computed(() => servers.value.some(server => server.id === editingId.value && server.managed_by_config_file));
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
			await load();
			if (editingId.value === server.id) resetForm();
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

	return (
		<ShadDialog
			open={props.open}
			onUpdateOpen={($event: any) => {
				emit('update:open', $event);
			}}
		>
			<ShadDialogContent class='max-h-[90dvh] overflow-y-auto p-4 sm:max-w-[560px] sm:p-6'>
				<ShadDialogHeader class='pr-6 text-left'>
					<ShadDialogTitle>
						<Text>{store.getTranslation(editing.value ? (editingId.value ? 'mcp.edit' : 'mcp.add') : 'mcp.manage_title')}</Text>
					</ShadDialogTitle>
					<If
						when={editing.value || !hasAccounts.value}
						else={
							<ShadDialogDescription class={cx('sr-only')}>
								<Text>{store.getTranslation('mcp.accounts.description')}</Text>
							</ShadDialogDescription>
						}
					>
						<ShadDialogDescription>
							<Text>{store.getTranslation('mcp.manage_description')}</Text>
						</ShadDialogDescription>
					</If>
				</ShadDialogHeader>
				<If
					when={loading.value}
					else={
						<If
							when={!editing.value}
							else={
								<View class='grid min-w-0 gap-4'>
									<If when={managed.value}>
										<ConfigFileNotice hint='mcp_server' testID='mcp-manager-config-file' />
									</If>
									<DisabledArea disabled={managed.value}>
										<HtmlLabel class='shrink grid gap-1.5 text-sm font-medium'>
											<Text class='shrink'>{store.getTranslation('mcp.name')}</Text>
											<ShadInput
												modelValue={form.name}
												onUpdateModelValue={($value: any) => {
													form.name = $value;
												}}
												placeholder={store.getTranslation('mcp.name_placeholder')}
											/>
										</HtmlLabel>
										<HtmlLabel class='shrink grid gap-1.5 text-sm font-medium'>
											<Text class='shrink'>{store.getTranslation('mcp.url')}</Text>
											<ShadInput
												modelValue={form.url}
												onUpdateModelValue={($value: any) => {
													form.url = $value;
												}}
												placeholder={store.getTranslation('mcp.url_placeholder')}
											/>
										</HtmlLabel>
										<If when={!isLocalMcpUrl(form.url)}>
											<McpOAuthFields
												modelValue={form.oauth}
												onUpdateModelValue={($value: any) => {
													form.oauth = $value;
												}}
											/>
										</If>
										<HtmlDetails class='shrink' open={!!form.headers}>
											<HtmlSummary class='cursor-pointer text-sm font-medium'>
												<Text>{store.getTranslation('mcp.headers')}</Text>
											</HtmlSummary>
											<HeaderEditor
												class='mt-2'
												modelValue={form.headers}
												onUpdateModelValue={($value: any) => {
													form.headers = $value;
												}}
											/>
										</HtmlDetails>
									</DisabledArea>
									<View class='shrink flex items-center gap-2'>
										<If when={!managed.value}>
											<ShadButton disabled={!canSave.value || saving.value} onClick={save}>
												<If
													when={saving.value}
													else={
														<If when={!editingId.value} else={<Check class='h-4 w-4' />}>
															<Plus class='h-4 w-4' />
														</If>
													}
												>
													<Loader2 class='h-4 w-4 animate-spin' />
												</If>
												<Text class='shrink min-w-auto'>{store.getTranslation('mcp.save')}</Text>
											</ShadButton>
										</If>
										<ShadButton disabled={saving.value} variant='ghost' onClick={resetForm}>
											<Text class='shrink min-w-auto'>{store.getTranslation(managed.value ? 'settings.back' : 'mcp.cancel')}</Text>
										</ShadButton>
									</View>
								</View>
							}
						>
							<ShadTabs
								class='min-w-0 gap-4'
								modelValue={tab.value}
								onUpdateModelValue={($value: any) => {
									tab.value = $value;
								}}
							>
								<If when={hasAccounts.value}>
									<ShadTabsList class='grid w-full grid-cols-2'>
										<ShadTabsTrigger value='accounts'>
											<Text class='shrink min-w-auto'>{store.getTranslation('mcp.accounts.title')}</Text>
										</ShadTabsTrigger>
										<ShadTabsTrigger value='servers' testID='mcp-servers-tab'>
											<Text class='shrink min-w-auto'>{store.getTranslation('mcp.accounts.servers')}</Text>
										</ShadTabsTrigger>
									</ShadTabsList>
								</If>
								<If when={hasAccounts.value}>
									<ShadTabsContent value='accounts'>
										<McpAccounts />
									</ShadTabsContent>
								</If>
								<ShadTabsContent class='space-y-3' value='servers'>
									<If
										when={servers.value.length === 0}
										else={
											<View class='block '>
												<Each of={each(servers.value)} key={server => server.id}>
													{server => (
														<View
															class='border-b border-border last:border-b-0 block py-3'
															testID='mcp-server-row'
															{...attributes({'data-name': server().name})}
														>
															<View class='flex flex-wrap items-center gap-2'>
																<Text class={cx('shrink w-full break-all text-sm font-medium text-foreground')}>{server().name}</Text>
																<ShadBadge class='text-xs uppercase' variant='secondary'>
																	<Text class='shrink min-w-auto'>{server().transport}</Text>
																</ShadBadge>
																<ShadBadge class='text-xs' variant={healthVariant(server().health_status)}>
																	<Text class='shrink min-w-auto'>{healthLabel(server().health_status)}</Text>
																</ShadBadge>
																<If when={server().managed_by_config_file}>
																	<ConfigFileBadge />
																</If>
																<Text class='shrink min-w-auto mr-auto text-xs text-muted-foreground'>
																	{server().discovered_tools.length} {store.getTranslation('mcp.discovered_tools')}
																</Text>
																<ShadSwitch
																	accessibilityLabel={server().name}
																	modelValue={server().is_enabled}
																	disabled={server().managed_by_config_file}
																	onUpdateModelValue={($event: any) => {
																		toggleEnabled(server(), $event);
																	}}
																/>
																<If when={props.admin}>
																	<ShadButton
																		class='h-8 w-8'
																		size='icon'
																		variant='ghost'
																		accessibilityHint={store.getTranslation('mcp.health_check')}
																		disabled={busyId.value === server().id}
																		testID={`mcp-health-${server().id}`}
																		onClick={() => {
																			checkHealth(server());
																		}}
																	>
																		<Activity class='h-4 w-4' />
																	</ShadButton>
																</If>
																<ShadButton
																	class='h-8 w-8'
																	size='icon'
																	variant='ghost'
																	accessibilityHint={store.getTranslation('mcp.discover')}
																	disabled={busyId.value === server().id}
																	onClick={() => {
																		discover(server());
																	}}
																>
																	<RefreshCw class={cx('h-4 w-4', busyId.value === server().id ? 'animate-spin' : '')} />
																</ShadButton>
																<ShadButton
																	class='h-8 w-8'
																	size='icon'
																	variant='ghost'
																	accessibilityHint={store.getTranslation('mcp.edit')}
																	onClick={() => {
																		startEdit(server());
																	}}
																>
																	<Pencil class='h-4 w-4' />
																</ShadButton>
																<If when={!server().managed_by_config_file}>
																	<ShadButton
																		class='h-8 w-8 text-destructive'
																		size='icon'
																		variant='ghost'
																		accessibilityHint={store.getTranslation('mcp.delete')}
																		onClick={() => {
																			remove(server());
																		}}
																	>
																		<Trash2 class='h-4 w-4' />
																	</ShadButton>
																</If>
															</View>
															<If when={server().discovered_tools.length}>
																<View class='mt-1 flex flex-wrap gap-1 pl-1'>
																	<Each of={each(server().discovered_tools)} key={name => name}>
																		{name => (
																			<ShadBadge class={cx('max-w-full break-all whitespace-normal text-xs')} variant='outline'>
																				<Text class='shrink min-w-auto'>{name()}</Text>
																			</ShadBadge>
																		)}
																	</Each>
																</View>
															</If>
														</View>
													)}
												</Each>
											</View>
										}
									>
										<Text class='py-6 text-center text-sm text-muted-foreground'>{store.getTranslation('mcp.no_servers')}</Text>
									</If>
									<ShadButton
										class='w-full'
										size='sm'
										testID='mcp-add-server'
										onClick={() => {
											editing.value = true;
										}}
									>
										<Plus class='size-4' />
										<Text class='shrink min-w-auto'>{store.getTranslation('mcp.add')}</Text>
									</ShadButton>
								</ShadTabsContent>
							</ShadTabs>
						</If>
					}
				>
					<Loader2 class='mx-auto my-6 size-5 animate-spin' />
				</If>
			</ShadDialogContent>
		</ShadDialog>
	);
}
