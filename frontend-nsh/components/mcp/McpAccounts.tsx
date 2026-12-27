import {cx} from '../../lib/utils';
import {window} from '../../lib/browser';
import {View, Text} from 'nsh';
import {each, onKeys} from '../../lib/vue';
import {HtmlForm, HtmlLabel} from '../../ui/html';
import {ShadButton, ShadInput, ShadDropdownMenu, ShadDropdownMenuTrigger, ShadDropdownMenuContent, ShadDropdownMenuItem} from '../../ui';
import {ArrowUpRight, CircleAlert, CircleCheck, Ellipsis, Loader2, Pencil, Plus, RefreshCw, Unlink} from '../../lib/icons';
import type {McpConnectionResponse} from '../../../frontend/types/generated/McpConnectionResponse';
import {useMainStore} from '../../stores';
import {useMcpConnectionStore} from '../../stores/mcpConnectionStore';
import {mcpErrorMessage} from '../../utils/mcp';
import {useRoute} from '../../lib/nuxt';
import {ref, computed} from '../../lib/vue';
import {renameMcpConnection, startMcpConnection, deleteMcpConnection} from '../../composables/api/mcp';
import type {ComponentProps} from '../../lib/vue';

export default function McpAccounts(props: ComponentProps) {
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
	const servers = computed(() =>
		mcpStore.servers.map(server => ({
			...server,
			accounts: mcpStore.connections.filter(connection => connection.server_id === server.id),
		}))
	);
	const duplicate = computed(() =>
		mcpStore.connections.some(
			connection =>
				connection.server_id === (renaming.value?.server_id ?? adding.value) && connection.id !== renaming.value?.id && connection.label === label.value.trim()
		)
	);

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

	return (
		<View class='shrink min-w-auto block' testID='mcp-accounts'>
			<Text class='pb-2 text-sm text-muted-foreground' web={{element: 'p'}}>
				{store.getTranslation('mcp.accounts.description')}
			</Text>
			<Each of={each(servers.value)} key={server => server.id}>
				{server => (
					<View class='border-border block space-y-3 border-b py-4 last:border-0 last:pb-0' testID={`mcp-accounts-${server().name}`} web={{element: 'section'}}>
						<View class='flex flex-wrap items-center justify-between gap-2'>
							<View class='shrink block min-w-0'>
								<Text class={cx('break-all text-sm font-semibold')} role='header' accessibilityLevel={3}>
									{server().name}
								</Text>
								<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
									<If when={server().shared}>
										<Text>{store.getTranslation('mcp.accounts.shared')}</Text>
									</If>
									<If when={server().shared && !server().accounts.length}>
										<Text>{' · '}</Text>
									</If>
									<If when={!server().accounts.length}>
										<Text>{store.getTranslation('mcp.accounts.none')}</Text>
									</If>
								</Text>
							</View>
							<If when={adding.value !== server().id}>
								<ShadButton
									size='sm'
									variant={server().accounts.length ? 'outline' : 'default'}
									disabled={busy.value}
									testID='mcp-account-add'
									onClick={() => {
										begin(server().id);
									}}
								>
									<Plus class='size-4' />
									<Text class='shrink min-w-auto'>{store.getTranslation('mcp.accounts.add')}</Text>
								</ShadButton>
							</If>
						</View>
						<If when={adding.value === server().id}>
							<HtmlForm
								class='grid gap-2 rounded-md bg-muted/50 p-3'
								onSubmit={() => {
									connect(server().id, label.value);
								}}
								onKeydown={onKeys('esc.stop.prevent', () => {
									!busy.value && (adding.value = null);
								})}
							>
								<HtmlLabel class='shrink grid gap-1.5 text-sm font-medium'>
									<Text class='shrink'>{store.getTranslation('mcp.accounts.label')}</Text>
									<ShadInput
										modelValue={label.value}
										onUpdateModelValue={($value: any) => {
											label.value = $value;
										}}
										autofocus
										disabled={busy.value}
										placeholder={store.getTranslation('mcp.accounts.label_placeholder')}
										maxlength='50'
										testID='mcp-account-label'
									/>
								</HtmlLabel>
								<If when={duplicate.value}>
									<Text class='shrink text-xs text-destructive' role='alert' web={{element: 'p'}}>
										{store.getTranslation('mcp.accounts.duplicate')}
									</Text>
								</If>
								<View class='shrink flex justify-end gap-2'>
									<ShadButton
										type='button'
										size='sm'
										variant='ghost'
										disabled={busy.value}
										onClick={() => {
											adding.value = null;
										}}
									>
										<Text class='shrink min-w-auto'>{store.getTranslation('mcp.cancel')}</Text>
									</ShadButton>
									<ShadButton
										type='submit'
										size='sm'
										disabled={busy.value || !label.value.trim() || duplicate.value}
										testID='mcp-account-connect'
										accessibilityState={{busy: connecting.value}}
									>
										<Text class='shrink min-w-auto' accessibilityLiveRegion='polite'>
											{store.getTranslation(connecting.value ? 'mcp.accounts.connecting' : 'mcp.accounts.connect')}
										</Text>
										<If when={connecting.value} else={<ArrowUpRight class='size-4' />}>
											<Loader2 class='size-4 animate-spin' />
										</If>
									</ShadButton>
								</View>
							</HtmlForm>
						</If>
						<Each of={each(server().accounts)} key={connection => connection.id}>
							{connection => (
								<View class='flex flex-wrap items-center gap-x-2 gap-y-1 text-sm' testID={`mcp-account-${connection().label}`}>
									<If
										when={renaming.value?.id === connection().id}
										else={
											<If
												when={removing.value === connection().id}
												else={
													<>
														<View class='flex min-w-0 flex-1 basis-40 items-center gap-2'>
															<If when={connection().needs_reconnect} else={<CircleCheck class='size-4 shrink-0 text-foreground' />}>
																<CircleAlert class='size-4 shrink-0 text-destructive' />
															</If>
															<View class='shrink block min-w-0'>
																<Text class={cx('break-all font-medium')} web={{element: 'p'}}>
																	{connection().label}
																</Text>
																<If when={connection().needs_reconnect}>
																	<Text class='text-xs text-destructive' web={{element: 'p'}}>
																		{store.getTranslation('mcp.accounts.needs_reconnect')}
																	</Text>
																</If>
																<If when={connection().account}>
																	<Text class={cx('break-all text-xs text-muted-foreground')} web={{element: 'p'}}>
																		{connection().account}
																	</Text>
																</If>
															</View>
														</View>
														<If when={connection().needs_reconnect}>
															<ShadButton
																size='sm'
																variant='outline'
																disabled={busy.value}
																testID='mcp-reconnect'
																onClick={() => {
																	connect(server().id, connection().label, connection().id);
																}}
															>
																<If when={pending.value === connection().id}>
																	<Loader2 class='size-4 animate-spin' />
																</If>
																<Text class='shrink min-w-auto'>{store.getTranslation('mcp.accounts.reconnect')}</Text>
															</ShadButton>
														</If>
														<ShadDropdownMenu>
															<ShadDropdownMenuTrigger asChild>
																<ShadButton
																	size='icon'
																	variant='ghost'
																	disabled={busy.value}
																	accessibilityLabel={store.getTranslation('mcp.accounts.actions', {label: connection().label})}
																	testID='mcp-account-actions'
																>
																	<If
																		when={!connection().needs_reconnect && pending.value === connection().id}
																		else={<Ellipsis class='size-4' />}
																	>
																		<Loader2 class='size-4 animate-spin' />
																	</If>
																</ShadButton>
															</ShadDropdownMenuTrigger>
															<ShadDropdownMenuContent align='end'>
																<ShadDropdownMenuItem
																	testID='mcp-account-rename'
																	onSelect={() => {
																		startRename(connection());
																	}}
																>
																	<Pencil />
																	<Text class='shrink min-w-auto'>{store.getTranslation('mcp.accounts.rename')}</Text>
																</ShadDropdownMenuItem>
																<If when={!connection().needs_reconnect}>
																	<ShadDropdownMenuItem
																		onSelect={() => {
																			connect(server().id, connection().label, connection().id);
																		}}
																	>
																		<RefreshCw />
																		<Text class='shrink min-w-auto'>{store.getTranslation('mcp.accounts.reconnect')}</Text>
																	</ShadDropdownMenuItem>
																</If>
																<ShadDropdownMenuItem
																	class='text-destructive'
																	testID={`mcp-account-disconnect-${connection().label}`}
																	onSelect={() => {
																		removing.value = connection().id;
																	}}
																>
																	<Unlink />
																	<Text class='shrink min-w-auto'>{store.getTranslation('mcp.accounts.disconnect')}</Text>
																</ShadDropdownMenuItem>
															</ShadDropdownMenuContent>
														</ShadDropdownMenu>
													</>
												}
											>
												<Text class={cx('shrink w-full break-all')} web={{element: 'p'}}>
													{store.getTranslation('mcp.accounts.confirm', {label: connection().label})}
												</Text>
												<ShadButton
													size='sm'
													variant='ghost'
													disabled={busy.value}
													onClick={() => {
														removing.value = null;
													}}
												>
													<Text class='shrink min-w-auto'>{store.getTranslation('mcp.cancel')}</Text>
												</ShadButton>
												<ShadButton
													size='sm'
													variant='destructive'
													disabled={busy.value}
													testID='mcp-confirm-disconnect'
													onClick={() => {
														disconnect(connection().id);
													}}
												>
													<Text class='shrink min-w-auto'>{store.getTranslation('mcp.accounts.disconnect')}</Text>
												</ShadButton>
											</If>
										}
									>
										<HtmlForm
											class='shrink grid w-full gap-2'
											onSubmit={() => {
												rename(connection());
											}}
											onKeydown={onKeys('esc.stop.prevent', () => {
												!busy.value && (renaming.value = null);
											})}
										>
											<HtmlLabel class='shrink grid gap-1.5 font-medium'>
												<Text class='shrink'>{store.getTranslation('mcp.accounts.label')}</Text>
												<ShadInput
													modelValue={label.value}
													onUpdateModelValue={($value: any) => {
														label.value = $value;
													}}
													autofocus
													disabled={busy.value}
													maxlength='50'
													testID='mcp-rename-label'
												/>
											</HtmlLabel>
											<If when={duplicate.value}>
												<Text class='shrink text-xs text-destructive' role='alert' web={{element: 'p'}}>
													{store.getTranslation('mcp.error.label_taken')}
												</Text>
											</If>
											<View class='shrink flex justify-end gap-2'>
												<ShadButton
													type='button'
													size='sm'
													variant='ghost'
													disabled={busy.value}
													onClick={() => {
														renaming.value = null;
													}}
												>
													<Text class='shrink min-w-auto'>{store.getTranslation('mcp.cancel')}</Text>
												</ShadButton>
												<ShadButton
													type='submit'
													size='sm'
													disabled={busy.value || !label.value.trim() || duplicate.value || label.value.trim() === connection().label}
													testID='mcp-rename-save'
												>
													<If when={pending.value === 'rename'}>
														<Loader2 class='size-4 animate-spin' />
													</If>
													<Text class='shrink min-w-auto'>{store.getTranslation('mcp.save')}</Text>
												</ShadButton>
											</View>
										</HtmlForm>
									</If>
								</View>
							)}
						</Each>
					</View>
				)}
			</Each>
		</View>
	);
}
