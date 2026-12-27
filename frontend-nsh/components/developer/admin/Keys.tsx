import {cx} from '../../../lib/utils';
import {View, Text, Scroll} from 'nsh';
import {onKeys, allKeys, each, Dynamic, unref} from '../../../lib/vue';
import {WideScroll, HtmlTable, HtmlCaption, HtmlThead, HtmlTr, HtmlTh, HtmlTbody, HtmlTd} from '../../../ui/html';
import DeveloperAdminKeyDetailDialog from './KeyDetailDialog';
import DeveloperAdminReasonDialog from './ReasonDialog';
import {
	ShadLabel,
	ShadInput,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadSwitch,
	ShadButton,
	ShadSkeleton,
	ShadBadge,
} from '../../../ui';
import {ADMIN_DEVELOPER_KEYS_EDIT} from '../../../../frontend/types/generated/permissions';
import {Ban, CheckCircle2, Eye, RefreshCw, Trash2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useGatewayAdminStore} from '../../../stores/gatewayAdminStore';
import {errorMessage} from '../../../utils/format';
import {ADMIN_KEY_STATUSES} from '../../../../frontend/types/gatewayAdmin';
import type {AdminKey, AdminKeyFilters, AdminKeyStatus, AdminTeam} from '../../../../frontend/types/gatewayAdmin';
import {ref, computed, onMounted} from '../../../lib/vue';
import {useAsyncAction} from '../../../composables/useAsyncAction';
import {formatDateTime} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function DeveloperAdminKeys(props: ComponentProps) {
	const store = useMainStore();
	const admin = useGatewayAdminStore();

	const keys = ref<AdminKey[]>([]);
	const teams = ref<AdminTeam[]>([]);
	const hasMore = ref(false);
	const page = ref(1);
	const {loading, run} = useAsyncAction();
	const search = ref('');
	const teamFilter = ref('all');
	const statusFilter = ref('all');
	const expiresTo = ref('');
	const lastUsedBefore = ref('');
	const neverUsed = ref(false);
	const inspectId = ref<string | null>(null);
	const pending = ref<{key: AdminKey; action: 'revoke' | 'disable' | 'enable'} | null>(null);
	const acting = ref(false);

	const canEdit = computed(() => store.hasPermission(ADMIN_DEVELOPER_KEYS_EDIT));

	function endOfDay(value: string): string | null {
		return value ? new Date(`${value}T23:59:59`).toISOString() : null;
	}

	function filters(): AdminKeyFilters {
		return {
			team_id: teamFilter.value === 'all' ? null : teamFilter.value,
			status: statusFilter.value === 'all' ? null : (statusFilter.value as AdminKeyStatus),
			expires_to: endOfDay(expiresTo.value),
			last_used_before: endOfDay(lastUsedBefore.value),
			never_used: neverUsed.value || null,
			search: search.value.trim() || null,
		};
	}

	async function load() {
		await run(
			async () => {
				const result = await admin.listKeys(filters(), page.value);
				keys.value = result.items;
				hasMore.value = result.has_more;
			},
			null,
			'developer.admin.keys.load_error'
		);
	}

	async function reload() {
		page.value = 1;
		await load();
	}

	function goto(next: number) {
		page.value = Math.max(1, next);
		load();
	}

	function setNeverUsed(value: boolean) {
		neverUsed.value = value;
		reload();
	}

	function ask(key: AdminKey, action: 'revoke' | 'disable' | 'enable') {
		pending.value = {key, action};
	}

	async function confirmAction(reason: string) {
		if (!pending.value) return;
		acting.value = true;
		try {
			await admin.keyAction(pending.value.key.id, pending.value.action, reason);
			store.toast(store.getTranslation('developer.admin.keys.action_done'), {type: 'success'});
			pending.value = null;
			await load();
		} catch (e: any) {
			store.toast(store.getTranslation('developer.admin.keys.action_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			acting.value = false;
		}
	}

	onMounted(async () => {
		admin
			.listTeams()
			.then(result => {
				teams.value = result.items;
			})
			.catch(() => {});
		await load();
	});

	return (
		<View class='shrink min-w-auto block space-y-4'>
			<View class='grid grid-cols-1 gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6'>
				<View class='shrink block space-y-1.5 sm:col-span-2'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.admin.keys.search')}</Text>
					</ShadLabel>
					<ShadInput
						modelValue={search.value}
						onUpdateModelValue={($value: any) => {
							search.value = $value;
						}}
						placeholder={store.getTranslation('developer.admin.keys.search_placeholder')}
						onKeyup={onKeys('enter', reload)}
					/>
				</View>
				<View class='shrink block space-y-1.5'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.admin.keys.team')}</Text>
					</ShadLabel>
					<ShadSelect
						modelValue={teamFilter.value}
						onUpdateModelValue={allKeys(($value: any) => {
							teamFilter.value = $value;
						}, reload)}
					>
						<ShadSelectTrigger class='w-full'>
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem value='all'>
								<Text>{store.getTranslation('developer.logs.all_teams')}</Text>
							</ShadSelectItem>
							<Each of={each(teams.value)} key={team => team.id}>
								{team => (
									<ShadSelectItem value={team().id}>
										<Text>{team().name}</Text>
									</ShadSelectItem>
								)}
							</Each>
						</ShadSelectContent>
					</ShadSelect>
				</View>
				<View class='shrink block space-y-1.5'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.admin.keys.status')}</Text>
					</ShadLabel>
					<ShadSelect
						modelValue={statusFilter.value}
						onUpdateModelValue={allKeys(($value: any) => {
							statusFilter.value = $value;
						}, reload)}
					>
						<ShadSelectTrigger class='w-full'>
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem value='all'>
								<Text>{store.getTranslation('developer.logs.all_statuses')}</Text>
							</ShadSelectItem>
							<Each of={each(ADMIN_KEY_STATUSES)} key={status => status}>
								{status => (
									<ShadSelectItem value={status()}>
										<Text>{store.getTranslation(`developer.status.${status()}`)}</Text>
									</ShadSelectItem>
								)}
							</Each>
						</ShadSelectContent>
					</ShadSelect>
				</View>
				<View class='shrink block space-y-1.5'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.admin.keys.expires_before')}</Text>
					</ShadLabel>
					<ShadInput
						modelValue={expiresTo.value}
						onUpdateModelValue={($value: any) => {
							expiresTo.value = $value;
						}}
						type='date'
						onChange={reload}
					/>
				</View>
				<View class='shrink block space-y-1.5'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.admin.keys.last_used_before')}</Text>
					</ShadLabel>
					<ShadInput
						modelValue={lastUsedBefore.value}
						onUpdateModelValue={($value: any) => {
							lastUsedBefore.value = $value;
						}}
						type='date'
						onChange={reload}
					/>
				</View>
				<View class='shrink flex items-center gap-2 sm:col-span-2 lg:col-span-6'>
					<ShadSwitch modelValue={neverUsed.value} onUpdateModelValue={setNeverUsed} />
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.admin.keys.never_used')}</Text>
					</ShadLabel>
					<ShadButton class='ml-auto' variant='outline' size='sm' onClick={reload}>
						<RefreshCw class='h-3.5 w-3.5' />
						<Text class='shrink min-w-auto'>{store.getTranslation('common.refresh')}</Text>
					</ShadButton>
				</View>
			</View>
			<If
				when={unref(loading)}
				else={
					<If
						when={!keys.value.length}
						else={
							<WideScroll class='rounded-lg border border-border bg-card' contentClass='block'>
								<HtmlTable class='w-full min-w-[900px] text-sm'>
									<HtmlCaption class={cx('sr-only')}>
										<Text>{store.getTranslation('developer.admin.keys.key')}</Text>
									</HtmlCaption>
									<HtmlThead>
										<HtmlTr class='border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground'>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.keys.key')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.keys.owner')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.keys.team')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.keys.status')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.keys.expires')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.keys.last_used')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 text-right font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.actions')}</Text>
											</HtmlTh>
										</HtmlTr>
									</HtmlThead>
									<HtmlTbody>
										<Each of={each(keys.value)} key={apiKey => apiKey.id}>
											{apiKey => (
												<HtmlTr class='border-b border-border/60 last:border-b-0'>
													<HtmlTd class='px-4 py-3'>
														<Text class='text-foreground' web={{element: 'p'}}>
															{apiKey().name}
														</Text>
														<Text class='font-mono text-xs text-muted-foreground' web={{element: 'p'}}>
															{apiKey().key_prefix}
															{'…'}
															{apiKey().last_four}
														</Text>
													</HtmlTd>
													<HtmlTd class='px-4 py-3 text-muted-foreground'>
														<Text>{apiKey().owner_username ?? store.getTranslation('developer.service.badge')}</Text>
													</HtmlTd>
													<HtmlTd class='px-4 py-3 text-muted-foreground'>
														<Text>{apiKey().team_name}</Text>
													</HtmlTd>
													<HtmlTd class='px-4 py-3'>
														<Text>
															<ShadBadge
																variant={
																	apiKey().status === 'active' ? 'default' : apiKey().status === 'revoked' ? 'destructive' : 'secondary'
																}
															>
																<Text class='shrink min-w-auto'>{store.getTranslation(`developer.status.${apiKey().status}`)}</Text>
															</ShadBadge>
														</Text>
													</HtmlTd>
													<HtmlTd class='whitespace-nowrap px-4 py-3 text-muted-foreground' nowrap>
														<Text>{formatDateTime(apiKey().expires_at)}</Text>
													</HtmlTd>
													<HtmlTd class='whitespace-nowrap px-4 py-3 text-muted-foreground' nowrap>
														<Text>{formatDateTime(apiKey().last_used_at)}</Text>
													</HtmlTd>
													<HtmlTd class='px-4 py-3'>
														<View class='flex justify-end gap-1'>
															<ShadButton
																variant='ghost'
																size='icon'
																accessibilityLabel={store.getTranslation('developer.admin.keys.inspect')}
																onClick={() => {
																	inspectId.value = apiKey().id;
																}}
															>
																<Eye class='h-4 w-4' />
															</ShadButton>
															<If when={canEdit.value && apiKey().status !== 'revoked'}>
																<ShadButton
																	variant='ghost'
																	size='icon'
																	accessibilityLabel={store.getTranslation(
																		apiKey().admin_disabled ? 'developer.admin.keys.enable' : 'developer.admin.keys.disable'
																	)}
																	onClick={() => {
																		ask(apiKey(), apiKey().admin_disabled ? 'enable' : 'disable');
																	}}
																>
																	<Dynamic class='h-4 w-4' is={apiKey().admin_disabled ? CheckCircle2 : Ban} />
																</ShadButton>
																<ShadButton
																	variant='ghost'
																	size='icon'
																	accessibilityLabel={store.getTranslation('developer.admin.keys.revoke')}
																	onClick={() => {
																		ask(apiKey(), 'revoke');
																	}}
																>
																	<Trash2 class='h-4 w-4 text-destructive' />
																</ShadButton>
															</If>
														</View>
													</HtmlTd>
												</HtmlTr>
											)}
										</Each>
									</HtmlTbody>
								</HtmlTable>
								<View class='flex items-center justify-between border-t border-border px-4 py-2'>
									<ShadButton
										variant='outline'
										size='sm'
										disabled={page.value <= 1}
										onClick={() => {
											goto(page.value - 1);
										}}
									>
										<Text class='shrink min-w-auto'>{store.getTranslation('common.previous')}</Text>
									</ShadButton>
									<Text class='shrink min-w-auto text-xs text-muted-foreground'>{page.value}</Text>
									<ShadButton
										variant='outline'
										size='sm'
										disabled={!hasMore.value}
										onClick={() => {
											goto(page.value + 1);
										}}
									>
										<Text class='shrink min-w-auto'>{store.getTranslation('common.next')}</Text>
									</ShadButton>
								</View>
							</WideScroll>
						}
					>
						<Text class='rounded-lg border border-dashed border-border bg-card py-12 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
							{store.getTranslation('developer.admin.keys.empty')}
						</Text>
					</If>
				}
			>
				<View class='block space-y-2'>
					<Each of={each(5)} key={n => n}>
						{n => <ShadSkeleton class='h-12 w-full' />}
					</Each>
				</View>
			</If>
			<DeveloperAdminKeyDetailDialog
				open={!!inspectId.value}
				keyId={inspectId.value}
				onUpdateOpen={() => {
					inspectId.value = null;
				}}
			/>
			<DeveloperAdminReasonDialog
				open={!!pending.value}
				title={store.getTranslation(`developer.admin.keys.${pending.value?.action ?? 'revoke'}_title`, {name: pending.value?.key.name ?? ''})}
				description={store.getTranslation(`developer.admin.keys.${pending.value?.action ?? 'revoke'}_description`)}
				confirmLabel={store.getTranslation(`developer.admin.keys.${pending.value?.action ?? 'revoke'}`)}
				destructive={pending.value?.action === 'revoke'}
				busy={acting.value}
				onUpdateOpen={() => {
					pending.value = null;
				}}
				onConfirm={confirmAction}
			/>
		</View>
	);
}
