import {View, Text} from 'nsh';
import {each, Dynamic} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlA} from '../../ui/html';
import SettingsPage from '../../components/settings/SettingsPage';
import SettingsConfigFileBadge from '../../components/settings/ConfigFileBadge';
import SettingsNoticeEditor from '../../components/settings/NoticeEditor';
import {
	ShadButton,
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadSwitch,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadDialogFooter,
} from '../../ui';
import {Bell, BellOff, ExternalLink, Eye, Info, OctagonAlert, Pencil, Plus, RefreshCw, Trash2, TriangleAlert} from '../../lib/icons';
import {useMainStore} from '../../stores';
import type {AdminNotice} from '../../../legacy/types/generated/AdminNotice';
import type {NoticeProvider} from '../../../legacy/types/generated/NoticeProvider';
import type {Page} from '../../../legacy/types/generated/Page';
import {ADMIN_NOTICES_EDIT, ADMIN_NOTICES_VIEW} from '../../../legacy/types/generated/permissions';
import {useNuxtApp} from '../../lib/nuxt';
import {computed, ref, reactive, watch, onMounted} from '../../lib/vue';
import {formatDateTime} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.notices', titleFallback: 'Notices'};

export default function PagesSettingsNotices(props: ComponentProps) {
	const store = useMainStore();
	const {$customFetch} = useNuxtApp();
	const t = (key: string) => store.getTranslation(`notices.admin.${key}`);
	const canView = computed(() => store.hasPermission(ADMIN_NOTICES_VIEW));
	const canEdit = computed(() => store.hasPermission(ADMIN_NOTICES_EDIT));
	const tab = ref('timeline');
	const options = {
		source: ['provider_status', 'manual'],
		level: ['info', 'warning', 'critical'],
		state: ['active', 'scheduled', 'expired', 'muted', 'resolved', 'stale', 'disabled'],
	};
	const filters = reactive({source: 'all', level: 'all', state: 'all'});
	const filtered = computed(() => Object.values(filters).some(value => value !== 'all'));
	const levelIcon = {info: Info, warning: TriangleAlert, critical: OctagonAlert};
	const levelClass = {info: 'text-muted-foreground', warning: 'text-foreground', critical: 'text-destructive'};
	const page = ref(1);
	const hasMore = ref(false);
	const items = ref<AdminNotice[]>([]);
	const providers = ref<NoticeProvider[]>([]);
	const loading = ref(true);
	const saving = ref(false);
	const editor = ref<AdminNotice | null>();
	const removing = ref<AdminNotice>();
	const busy = computed(() => loading.value || saving.value);
	const failed = ref(false);
	let request = 0;

	function statusColor(status: string) {
		if (status === 'operational') return 'bg-success';
		if (status === 'major_outage') return 'bg-destructive';
		if (['maintenance', 'degraded', 'partial_outage', 'stale'].includes(status)) return 'bg-warning';
		return 'bg-muted-foreground';
	}

	function reset() {
		Object.assign(filters, {source: 'all', level: 'all', state: 'all'});
	}

	async function load() {
		if (!canView.value) return;
		const id = ++request;
		loading.value = true;
		failed.value = false;
		try {
			if (tab.value === 'providers') {
				const result = await $customFetch<NoticeProvider[]>('/api/v1/admin/notices/providers');
				if (request === id) providers.value = result;
			} else {
				const query = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== 'all'));
				const result = await $customFetch<Page<AdminNotice>>('/api/v1/admin/notices', {query: {...query, page: page.value, size: 25}});
				if (request !== id) return;
				items.value = result.items;
				hasMore.value = result.has_more;
			}
		} catch {
			if (request === id) failed.value = true;
		} finally {
			if (request === id) loading.value = false;
		}
	}

	async function saved() {
		if (editor.value === null) {
			reset();
			page.value = 1;
		}
		editor.value = undefined;
		store.toast(t('saved'), {type: 'success'});
		await load();
	}

	async function remove() {
		if (!removing.value) return;
		saving.value = true;
		try {
			await $customFetch(`/api/v1/admin/notices/${removing.value.notice.id}`, {method: 'DELETE'});
			removing.value = undefined;
			if (items.value.length === 1 && page.value > 1) page.value--;
			else await load();
		} catch {
			store.toast(t('delete_error'), {type: 'error'});
		} finally {
			saving.value = false;
		}
	}

	async function mute(id: string, muted: boolean, provider = false) {
		saving.value = true;
		try {
			await $customFetch(`/api/v1/admin/notices/${provider ? 'providers/' : ''}${id}/mute`, {method: 'PUT', body: {muted}});
			store.toast(t('saved'), {type: 'success'});
			await load();
		} catch {
			store.toast(t('mute_error'), {type: 'error'});
		} finally {
			saving.value = false;
		}
	}

	watch(filters, () => {
		page.value = 1;
	});
	onMounted(() => {
		watch([canView, tab, filters, page], load, {immediate: true});
	});

	return (
		<SettingsPage
			title={t('title')}
			description={t('description')}
			actionsSlot={() => (
				<>
					<ShadButton variant='outline' size='sm' disabled={busy.value} onClick={load}>
						<RefreshCw class={cx('size-4', {'animate-spin': loading.value})} />
						<Text class='shrink min-w-auto'>{t('refresh')}</Text>
					</ShadButton>
					<If when={canEdit.value && tab.value === 'timeline'}>
						<ShadButton
							size='sm'
							testID='notice-create'
							onClick={() => {
								editor.value = null;
							}}
						>
							<Plus class='size-4' />
							<Text class='shrink min-w-auto'>{t('create')}</Text>
						</ShadButton>
					</If>
				</>
			)}
		>
			<ShadTabs
				class='mb-5'
				modelValue={tab.value}
				onUpdateModelValue={($value: any) => {
					tab.value = $value;
				}}
			>
				<ShadTabsList>
					<ShadTabsTrigger value='timeline' testID='notices-timeline'>
						<Text class='shrink min-w-auto'>{t('timeline')}</Text>
					</ShadTabsTrigger>
					<ShadTabsTrigger value='providers' testID='notices-providers'>
						<Text class='shrink min-w-auto'>{t('providers')}</Text>
					</ShadTabsTrigger>
				</ShadTabsList>
			</ShadTabs>
			<If
				when={tab.value === 'timeline'}
				else={
					<Text class='mb-4 max-w-prose text-sm text-muted-foreground' web={{element: 'p'}}>
						{t('provider_hint')}
					</Text>
				}
			>
				<View class='mb-4 flex flex-wrap gap-2'>
					<Each of={Object.entries(options)} key={([key]) => key}>
						{entry => {
							const [key, choices] = [() => entry()[0], () => entry()[1]];
							return (
								<ShadSelect
									modelValue={filters[key()]}
									onUpdateModelValue={($value: any) => {
										filters[key()] = $value;
									}}
								>
									<ShadSelectTrigger class='w-full sm:w-48' accessibilityLabel={t(key())} testID={`notices-filter-${key()}`}>
										<ShadSelectValue />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<ShadSelectItem value='all'>
											<Text>{t(`all_${key()}`)}</Text>
										</ShadSelectItem>
										<Each of={each(choices())} key={value => value}>
											{value => (
												<ShadSelectItem value={value()}>
													<Text>{t(value())}</Text>
												</ShadSelectItem>
											)}
										</Each>
									</ShadSelectContent>
								</ShadSelect>
							);
						}}
					</Each>
					<If when={filtered.value}>
						<ShadButton size='sm' variant='ghost' onClick={reset}>
							<Text class='shrink min-w-auto'>{t('reset')}</Text>
						</ShadButton>
					</If>
				</View>
			</If>
			<If
				when={failed.value}
				else={
					<If
						when={loading.value}
						else={
							<If
								when={tab.value === 'timeline'}
								else={
									<If
										when={providers.value.length}
										else={
											<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
												{t('no_providers')}
											</Text>
										}
									>
										<View class='border-border block rounded-lg border text-sm'>
											<View class='border-b border-border last:border-b-0 hidden grid-cols-[1fr_1fr_1fr_10rem] gap-4 px-4 py-2.5 text-xs font-medium text-muted-foreground lg:grid'>
												<Each of={each(['provider', 'state', 'checked', 'automatic'])} key={column => column}>
													{column => <Text class='shrink'>{t(column())}</Text>}
												</Each>
											</View>
											<Each of={each(providers.value)} key={provider => provider.id}>
												{provider => (
													<View
														class='border-b border-border last:border-b-0 grid grid-cols-[1fr_auto] items-center gap-3 p-4 lg:grid-cols-[1fr_1fr_1fr_10rem] lg:gap-4'
														testID='notice-provider'
													>
														<If
															when={provider().page_url}
															else={<Text class={cx('shrink font-medium wrap-anywhere')}>{provider().name}</Text>}
														>
															<HtmlA
																class={cx('shrink inline-flex items-center gap-1.5 font-medium wrap-anywhere hover:underline')}
																href={provider().page_url}
																target='_blank'
																rel='noopener noreferrer'
															>
																<Text class='shrink min-w-auto'>{provider().name}</Text>
																<ExternalLink class='size-3.5 shrink-0 text-muted-foreground' />
															</HtmlA>
														</If>
														<View class='shrink inline-flex items-center gap-2'>
															<View class={cx('block size-2 shrink-0 rounded-full', statusColor(provider().status))} />
															<Text class='shrink min-w-auto'>{t(provider().status)}</Text>
														</View>
														<View class='shrink block text-xs text-muted-foreground tabular-nums'>
															<Text class='block lg:hidden'>{t('checked')}</Text>
															<Text>{provider().checked_at ? formatDateTime(provider().checked_at) : '–'}</Text>
														</View>
														<If when={provider().page_url}>
															<View class='shrink flex justify-end gap-2 lg:justify-start'>
																<If when={canEdit.value}>
																	<ShadSwitch
																		accessibilityLabel={`${t('automatic')} · ${provider().name}`}
																		modelValue={!provider().muted}
																		disabled={busy.value}
																		onUpdateModelValue={() => {
																			mute(provider().id, !provider().muted, true);
																		}}
																	/>
																</If>
																<Text class='shrink min-w-auto'>{t(provider().muted ? 'off' : 'on')}</Text>
															</View>
														</If>
													</View>
												)}
											</Each>
										</View>
									</If>
								}
							>
								<If
									when={!items.value.length}
									else={
										<View class='border-border block rounded-lg border text-sm'>
											<View class='border-b border-border last:border-b-0 hidden gap-4 px-4 py-2.5 text-xs font-medium text-muted-foreground lg:grid lg:grid-cols-[minmax(0,1fr)_9rem_7rem_8rem_10rem]'>
												<Each of={each(['notice', 'source', 'level', 'state'])} key={column => column}>
													{column => <Text class='shrink'>{t(column())}</Text>}
												</Each>
											</View>
											<Each of={each(items.value)} key={row => row.notice.id}>
												{row => (
													<View
														class='border-b border-border last:border-b-0 flex flex-wrap items-center gap-x-4 gap-y-2 p-4 lg:grid lg:grid-cols-[minmax(0,1fr)_9rem_7rem_8rem_10rem]'
														testID='admin-notice'
													>
														<View class={cx('shrink block w-full min-w-0 space-y-1 wrap-anywhere')}>
															<View class='flex flex-wrap items-center gap-2'>
																<Text class='shrink min-w-auto font-medium' web={{element: 'p'}}>
																	{row().notice.title}
																</Text>
																<If when={row().managed_by_config_file}>
																	<SettingsConfigFileBadge />
																</If>
															</View>
															<If when={row().notice.body}>
																<Text class={cx('whitespace-pre-line text-muted-foreground')} web={{element: 'p'}}>
																	{row().notice.body}
																</Text>
															</If>
															<View class='flex flex-wrap items-center gap-3 text-xs text-muted-foreground'>
																<If when={row().notice.starts_at}>
																	<Text class='shrink min-w-auto' datetime={row().notice.starts_at}>
																		{t('starts')} {formatDateTime(row().notice.starts_at)}
																	</Text>
																</If>
																<If when={row().notice.ends_at}>
																	<Text class='shrink min-w-auto' datetime={row().notice.ends_at}>
																		{t('ends')} {formatDateTime(row().notice.ends_at)}
																	</Text>
																</If>
																<If when={!row().notice.starts_at && !row().notice.ends_at}>
																	<Text class='shrink min-w-auto' datetime={row().notice.updated_at}>
																		{formatDateTime(row().notice.updated_at)}
																	</Text>
																</If>
																<If when={row().notice.link}>
																	<HtmlA
																		class='shrink min-w-auto inline-flex items-center gap-1 hover:underline'
																		href={row().notice.link}
																		target='_blank'
																		rel='noopener noreferrer'
																	>
																		<Text class='shrink min-w-auto'>{store.getTranslation('notices.details')}</Text>
																		<ExternalLink class='size-3' />
																	</HtmlA>
																</If>
															</View>
														</View>
														<View class={cx('shrink block min-w-0 wrap-anywhere')}>
															<Text>{t(row().source)}</Text>
															<If when={row().provider_name}>
																<Text class='block text-xs text-muted-foreground'>{row().provider_name}</Text>
															</If>
														</View>
														<View class={cx('shrink min-w-auto inline-flex items-center gap-1.5', levelClass[row().notice.level])}>
															<Dynamic class='size-4' is={levelIcon[row().notice.level]} />
															<Text class='shrink min-w-auto'>{t(row().notice.level)}</Text>
														</View>
														<Text class={cx('shrink min-w-auto', row().state === 'active' ? 'font-medium' : 'text-muted-foreground')}>
															{t(row().provider_muted && row().state === 'muted' ? 'provider_muted' : row().state)}
														</Text>
														<If
															when={row().source === 'manual' && (canEdit.value || row().managed_by_config_file)}
															else={
																<If when={canEdit.value && !row().resolved_at}>
																	<View class='shrink min-w-auto block ml-auto'>
																		<Text>
																			<ShadButton
																				size='sm'
																				variant='outline'
																				disabled={busy.value || row().provider_muted}
																				testID='notice-mute'
																				onClick={() => {
																					mute(row().notice.id, !row().muted);
																				}}
																			>
																				<Dynamic class='size-4' is={row().muted ? Bell : BellOff} />
																				<Text class='shrink min-w-auto'>{t(row().muted ? 'unmute' : 'mute')}</Text>
																			</ShadButton>
																		</Text>
																	</View>
																</If>
															}
														>
															<View class='shrink min-w-auto ml-auto flex gap-1'>
																<ShadButton
																	size='sm'
																	variant='outline'
																	testID={row().managed_by_config_file ? 'notice-view' : 'notice-edit'}
																	disabled={busy.value}
																	onClick={() => {
																		editor.value = row();
																	}}
																>
																	<Dynamic class='size-4' is={row().managed_by_config_file ? Eye : Pencil} />
																	<Text class='shrink min-w-auto'>{t(row().managed_by_config_file ? 'view' : 'edit')}</Text>
																</ShadButton>
																<If when={!row().managed_by_config_file}>
																	<ShadButton
																		class='size-8 hover:text-destructive'
																		size='icon'
																		variant='ghost'
																		testID='notice-delete'
																		disabled={busy.value}
																		accessibilityLabel={t('delete')}
																		onClick={() => {
																			removing.value = row();
																		}}
																	>
																		<Trash2 class='size-4' />
																	</ShadButton>
																</If>
															</View>
														</If>
													</View>
												)}
											</Each>
										</View>
									}
								>
									<View class='border-border block rounded-lg border border-dashed py-12 text-center' testID='notices-empty'>
										<Text>
											<Bell class='mx-auto mb-3 size-5 text-muted-foreground' />
										</Text>
										<Text class='text-sm font-medium' web={{element: 'p'}}>
											{t(filtered.value ? 'no_match' : 'empty')}
										</Text>
										<If when={!filtered.value}>
											<Text class='mt-1 text-sm text-muted-foreground' web={{element: 'p'}}>
												{t('empty_hint')}
											</Text>
										</If>
									</View>
								</If>
								<If when={page.value > 1 || hasMore.value}>
									<View class='mt-4 flex justify-end gap-2'>
										<ShadButton
											size='sm'
											variant='outline'
											disabled={busy.value || page.value === 1}
											onClick={() => {
												page.value--;
											}}
										>
											<Text class='shrink min-w-auto'>{t('previous')}</Text>
										</ShadButton>
										<ShadButton
											size='sm'
											variant='outline'
											disabled={busy.value || !hasMore.value}
											onClick={() => {
												page.value++;
											}}
										>
											<Text class='shrink min-w-auto'>{t('next')}</Text>
										</ShadButton>
									</View>
								</If>
							</If>
						}
					>
						<Text class='py-6 text-sm text-muted-foreground' role='status' web={{element: 'p'}}>
							{t('loading')}
						</Text>
					</If>
				}
			>
				<Text class='py-6 text-sm text-destructive' role='alert' web={{element: 'p'}}>
					{t('load_error')}
				</Text>
			</If>
			<If when={editor.value !== undefined}>
				<SettingsNoticeEditor
					row={editor.value}
					onClose={() => {
						editor.value = undefined;
					}}
					onSaved={saved}
				/>
			</If>
			<ShadDialog open={!!removing.value} onUpdateOpen={open => !open && !saving.value && (removing.value = undefined)}>
				<ShadDialogContent>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{t('delete_notice')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription class={cx('wrap-anywhere')}>
							<Text>{removing.value?.notice.title}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							disabled={saving.value}
							onClick={() => {
								removing.value = undefined;
							}}
						>
							<Text class='shrink min-w-auto'>{t('cancel')}</Text>
						</ShadButton>
						<ShadButton variant='destructive' testID='notice-confirm-delete' disabled={saving.value} onClick={remove}>
							<Text class='shrink min-w-auto'>{t('delete')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</SettingsPage>
	);
}
