import {navigator} from '../../lib/browser';
import {View, Text, Scroll} from 'nsh';
import {allKeys, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {WideScroll, HtmlTable, HtmlCaption, HtmlThead, HtmlTr, HtmlTh, HtmlTbody, HtmlTd, HtmlButton} from '../../ui/html';
import {ShadButton, ShadFormField, ShadLabel, ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem, ShadInput, ShadSkeleton} from '../../ui';
import {AlertTriangle, Copy, Download, FileJson, RefreshCw, ScrollText} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useDeveloperStore} from '../../stores/developerStore';
import {downloadFile, formatLatency, requestLogsCsv} from '../../utils/developer';
import {REQUEST_LOG_ERROR_CATEGORIES} from '../../../frontend/types/developer';
import type {DeveloperRequestLog, RequestLogErrorCategory, RequestLogFilters, RequestLogStatus} from '../../../frontend/types/developer';
import {ref, computed, onMounted} from '../../lib/vue';
import {errorMessage, formatDateTime, formatMoney} from '../../utils/format';
import {translateOr} from '../../utils/translate';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'developer.nav.logs', titleFallback: 'Request Logs'};

export default function PagesDeveloperLogs(props: ComponentProps) {
	const store = useMainStore();
	const developer = useDeveloperStore();

	const scopeFilter = ref('mine');
	const teamFilter = ref('all');
	const keyFilter = ref('all');
	const statusFilter = ref('all');
	const categoryFilter = ref('all');
	const modelFilter = ref('');
	const providerFilter = ref('');
	const fromFilter = ref('');
	const toFilter = ref('');
	const logs = ref<DeveloperRequestLog[]>([]);
	const hasMore = ref(false);
	const page = ref(1);
	const loading = ref(true);
	const error = ref(false);
	const exporting = ref(false);
	const retentionDays = ref('30');
	const retentionOptions = [7, 14, 30, 90, 365];

	const serviceScope = computed(() => scopeFilter.value !== 'mine');

	const keyOptions = computed(() =>
		serviceScope.value ? developer.teamKeys.filter(key => key.team_id === scopeFilter.value && key.owner_username === null) : developer.keys
	);

	function changeScope() {
		keyFilter.value = 'all';
		teamFilter.value = 'all';
		reload();
	}

	function filters(): RequestLogFilters {
		return {
			scope: serviceScope.value ? 'team_service' : null,
			team_id: serviceScope.value ? scopeFilter.value : teamFilter.value === 'all' ? null : teamFilter.value,
			api_key_id: keyFilter.value === 'all' ? null : keyFilter.value,
			status: statusFilter.value === 'all' ? null : (statusFilter.value as RequestLogStatus),
			error_category: categoryFilter.value === 'all' ? null : (categoryFilter.value as RequestLogErrorCategory),
			model: modelFilter.value.trim() || null,
			provider: providerFilter.value.trim() || null,
			from: fromFilter.value || null,
			to: toFilter.value || null,
		};
	}

	function keyName(id: string | null): string {
		return (id && (developer.keys.find(key => key.id === id) ?? developer.teamKeys.find(key => key.id === id))?.name) || '–';
	}

	async function copyRequestId(id: string) {
		try {
			await navigator.clipboard.writeText(id);
			store.toast(store.getTranslation('developer.logs.request_id_copied'), {type: 'success'});
		} catch {
			store.toast(store.getTranslation('developer.logs.request_id_copy_error'), {type: 'error'});
		}
	}

	async function load() {
		loading.value = true;
		error.value = false;
		try {
			const result = await developer.loadRequestLogs(filters(), page.value);
			logs.value = result.items;
			hasMore.value = result.has_more;
		} catch (e: any) {
			error.value = true;
			store.toast(store.getTranslation('developer.logs.load_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			loading.value = false;
		}
	}

	async function reload() {
		page.value = 1;
		await load();
	}

	function previousPage() {
		page.value = Math.max(1, page.value - 1);
		load();
	}

	function nextPage() {
		page.value += 1;
		load();
	}

	async function saveRetention() {
		const days = Number(retentionDays.value);
		if (!days) return;
		try {
			const saved = await developer.setRequestLogRetention(days);
			retentionDays.value = String(saved);
			store.toast(store.getTranslation('developer.logs.retention_saved'), {type: 'success'});
		} catch (e: any) {
			store.toast(store.getTranslation('developer.logs.retention_error'), {type: 'error', description: errorMessage(e, '')});
		}
	}

	async function exportLogs(format: 'csv' | 'json') {
		exporting.value = true;
		try {
			const rows = await developer.exportRequestLogs(filters());
			const stamp = new Date().toISOString().slice(0, 10);
			if (format === 'csv') {
				downloadFile(`request-logs-${stamp}.csv`, requestLogsCsv(rows), 'text/csv');
			} else {
				downloadFile(`request-logs-${stamp}.json`, JSON.stringify(rows, null, 2), 'application/json');
			}
		} catch (e: any) {
			store.toast(store.getTranslation('developer.logs.export_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			exporting.value = false;
		}
	}

	onMounted(async () => {
		await Promise.all([
			developer.ensureLoaded().catch(() => {}),
			developer
				.getRequestLogRetention()
				.then(days => {
					retentionDays.value = String(days);
				})
				.catch(() => {}),
		]);
		await load();
	});

	return (
		<View class='shrink min-w-auto block w-full space-y-4'>
			<View class='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
				<View class='shrink block'>
					<Text class='text-lg font-semibold text-foreground' role='header' accessibilityLevel={2}>
						{store.getTranslation('developer.logs.title')}
					</Text>
					<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('developer.logs.description')}
					</Text>
				</View>
				<View class='shrink flex flex-wrap items-center gap-2'>
					<ShadButton
						variant='outline'
						size='sm'
						disabled={exporting.value}
						onClick={() => {
							exportLogs('csv');
						}}
					>
						<Download class='h-3.5 w-3.5' />
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.logs.export_csv')}</Text>
					</ShadButton>
					<ShadButton
						variant='outline'
						size='sm'
						disabled={exporting.value}
						onClick={() => {
							exportLogs('json');
						}}
					>
						<FileJson class='h-3.5 w-3.5' />
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.logs.export_json')}</Text>
					</ShadButton>
				</View>
			</View>
			<View class='block space-y-3 rounded-lg border border-border bg-card p-4'>
				<View class='grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4'>
					<If when={developer.managedTeams.length}>
						<ShadFormField>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.logs.scope')}</Text>
							</ShadLabel>
							<ShadSelect
								modelValue={scopeFilter.value}
								onUpdateModelValue={allKeys(($value: any) => {
									scopeFilter.value = $value;
								}, changeScope)}
							>
								<ShadSelectTrigger class='w-full'>
									<ShadSelectValue />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<ShadSelectItem value='mine'>
										<Text>{store.getTranslation('developer.logs.scope_mine')}</Text>
									</ShadSelectItem>
									<Each of={each(developer.managedTeams)} key={team => team.id}>
										{team => (
											<ShadSelectItem value={team().id}>
												<Text>{store.getTranslation('developer.logs.scope_service', {team: team().name})}</Text>
											</ShadSelectItem>
										)}
									</Each>
								</ShadSelectContent>
							</ShadSelect>
						</ShadFormField>
					</If>
					<If when={!serviceScope.value}>
						<ShadFormField>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.logs.team')}</Text>
							</ShadLabel>
							<ShadSelect
								modelValue={teamFilter.value}
								onUpdateModelValue={allKeys(($value: any) => {
									teamFilter.value = $value;
								}, reload)}
							>
								<ShadSelectTrigger class='w-full'>
									<ShadSelectValue placeholder={store.getTranslation('developer.logs.all_teams')} />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<ShadSelectItem value='all'>
										<Text>{store.getTranslation('developer.logs.all_teams')}</Text>
									</ShadSelectItem>
									<Each of={each(developer.teams)} key={team => team.id}>
										{team => (
											<ShadSelectItem value={team().id}>
												<Text>{team().name}</Text>
											</ShadSelectItem>
										)}
									</Each>
								</ShadSelectContent>
							</ShadSelect>
						</ShadFormField>
					</If>
					<ShadFormField>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.logs.api_key')}</Text>
						</ShadLabel>
						<ShadSelect
							modelValue={keyFilter.value}
							onUpdateModelValue={allKeys(($value: any) => {
								keyFilter.value = $value;
							}, reload)}
						>
							<ShadSelectTrigger class='w-full'>
								<ShadSelectValue placeholder={store.getTranslation('developer.logs.all_keys')} />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<ShadSelectItem value='all'>
									<Text>{store.getTranslation('developer.logs.all_keys')}</Text>
								</ShadSelectItem>
								<Each of={each(keyOptions.value)} key={apiKey => apiKey.id}>
									{apiKey => (
										<ShadSelectItem value={apiKey().id}>
											<Text>{apiKey().name}</Text>
										</ShadSelectItem>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
					</ShadFormField>
					<ShadFormField>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.logs.status')}</Text>
						</ShadLabel>
						<ShadSelect
							modelValue={statusFilter.value}
							onUpdateModelValue={allKeys(($value: any) => {
								statusFilter.value = $value;
							}, reload)}
						>
							<ShadSelectTrigger class='w-full'>
								<ShadSelectValue placeholder={store.getTranslation('developer.logs.all_statuses')} />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<ShadSelectItem value='all'>
									<Text>{store.getTranslation('developer.logs.all_statuses')}</Text>
								</ShadSelectItem>
								<ShadSelectItem value='success'>
									<Text>{store.getTranslation('developer.logs.status_success')}</Text>
								</ShadSelectItem>
								<ShadSelectItem value='error'>
									<Text>{store.getTranslation('developer.logs.status_error')}</Text>
								</ShadSelectItem>
							</ShadSelectContent>
						</ShadSelect>
					</ShadFormField>
					<ShadFormField>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.logs.error_category')}</Text>
						</ShadLabel>
						<ShadSelect
							modelValue={categoryFilter.value}
							onUpdateModelValue={allKeys(($value: any) => {
								categoryFilter.value = $value;
							}, reload)}
						>
							<ShadSelectTrigger class='w-full'>
								<ShadSelectValue placeholder={store.getTranslation('developer.logs.all_categories')} />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<ShadSelectItem value='all'>
									<Text>{store.getTranslation('developer.logs.all_categories')}</Text>
								</ShadSelectItem>
								<Each of={each(REQUEST_LOG_ERROR_CATEGORIES)} key={category => category}>
									{category => (
										<ShadSelectItem value={category()}>
											<Text>{store.getTranslation(`developer.logs.category_${category()}`)}</Text>
										</ShadSelectItem>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
					</ShadFormField>
					<ShadFormField>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.logs.model')}</Text>
						</ShadLabel>
						<ShadInput
							modelValue={modelFilter.value}
							onUpdateModelValue={($value: any) => {
								modelFilter.value = $value;
							}}
							placeholder={store.getTranslation('developer.logs.model_placeholder')}
							onChange={reload}
						/>
					</ShadFormField>
					<ShadFormField>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.logs.provider')}</Text>
						</ShadLabel>
						<ShadInput
							modelValue={providerFilter.value}
							onUpdateModelValue={($value: any) => {
								providerFilter.value = $value;
							}}
							placeholder={store.getTranslation('developer.logs.provider_placeholder')}
							onChange={reload}
						/>
					</ShadFormField>
					<ShadFormField>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.logs.from')}</Text>
						</ShadLabel>
						<ShadInput
							modelValue={fromFilter.value}
							onUpdateModelValue={($value: any) => {
								fromFilter.value = $value;
							}}
							type='date'
							onChange={reload}
						/>
					</ShadFormField>
					<ShadFormField>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.logs.to')}</Text>
						</ShadLabel>
						<ShadInput
							modelValue={toFilter.value}
							onUpdateModelValue={($value: any) => {
								toFilter.value = $value;
							}}
							type='date'
							onChange={reload}
						/>
					</ShadFormField>
				</View>
				<View class='flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between'>
					<ShadFormField class='flex flex-wrap items-center gap-2 space-y-0'>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.logs.retention')}</Text>
						</ShadLabel>
						<ShadSelect
							modelValue={retentionDays.value}
							onUpdateModelValue={allKeys(($value: any) => {
								retentionDays.value = $value;
							}, saveRetention)}
						>
							<ShadSelectTrigger class='w-32'>
								<ShadSelectValue />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<Each of={each(retentionOptions)} key={days => days}>
									{days => (
										<ShadSelectItem value={String(days())}>
											<Text>{store.getTranslation('developer.logs.retention_days', {count: days()})}</Text>
										</ShadSelectItem>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
						<Text class='max-w-full text-xs text-muted-foreground'>{store.getTranslation('developer.logs.retention_hint')}</Text>
					</ShadFormField>
					<ShadButton variant='outline' size='sm' onClick={reload}>
						<RefreshCw class='h-3.5 w-3.5' accessibilityElementsHidden />
						<Text class='shrink min-w-auto'>{store.getTranslation('common.refresh')}</Text>
					</ShadButton>
				</View>
			</View>
			<If
				when={loading.value}
				else={
					<If
						when={error.value}
						else={
							<If
								when={!logs.value.length}
								else={
									<WideScroll class='rounded-lg border border-border bg-card' contentClass='block'>
										<HtmlTable class='w-full min-w-[1250px] text-sm'>
											<HtmlCaption class={cx('sr-only')}>
												<Text>{store.getTranslation('developer.logs.title')}</Text>
											</HtmlCaption>
											<HtmlThead>
												<HtmlTr class='border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground'>
													<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
														<Text>{store.getTranslation('developer.logs.time')}</Text>
													</HtmlTh>
													<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
														<Text>{store.getTranslation('developer.logs.request_id')}</Text>
													</HtmlTh>
													<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
														<Text>{store.getTranslation('developer.logs.model')}</Text>
													</HtmlTh>
													<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
														<Text>{store.getTranslation('developer.logs.served_by')}</Text>
													</HtmlTh>
													<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
														<Text>{store.getTranslation('developer.logs.api_key')}</Text>
													</HtmlTh>
													<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
														<Text>{store.getTranslation('developer.logs.status')}</Text>
													</HtmlTh>
													<HtmlTh class='font-bold px-4 py-3 text-right font-medium' scope='col'>
														<Text>{store.getTranslation('developer.logs.latency')}</Text>
													</HtmlTh>
													<HtmlTh class='font-bold px-4 py-3 text-right font-medium' scope='col'>
														<Text>{store.getTranslation('developer.logs.ttft')}</Text>
													</HtmlTh>
													<HtmlTh class='font-bold px-4 py-3 text-right font-medium' scope='col'>
														<Text>{store.getTranslation('developer.logs.tokens')}</Text>
													</HtmlTh>
													<HtmlTh class='font-bold px-4 py-3 text-right font-medium' scope='col'>
														<Text>{store.getTranslation('developer.logs.cost')}</Text>
													</HtmlTh>
												</HtmlTr>
											</HtmlThead>
											<HtmlTbody>
												<Each of={each(logs.value)} key={log => log.id}>
													{log => (
														<HtmlTr class='border-b border-border/60 last:border-b-0'>
															<HtmlTd class='whitespace-nowrap px-4 py-3 text-muted-foreground' nowrap>
																<Text>{formatDateTime(log().created_at)}</Text>
															</HtmlTd>
															<HtmlTd class='whitespace-nowrap px-4 py-3' nowrap>
																<Text>
																	<If when={log().request_id} else={<Text class='text-muted-foreground'>{'–'}</Text>}>
																		<HtmlButton
																			class='inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground hover:text-foreground'
																			type='button'
																			accessibilityHint={store.getTranslation('developer.logs.copy_request_id')}
																			onClick={() => {
																				copyRequestId(log().request_id);
																			}}
																		>
																			<Text class='shrink min-w-auto'>{log().request_id.slice(0, 8)}</Text>
																			<Copy class='h-3 w-3' />
																		</HtmlButton>
																	</If>
																</Text>
															</HtmlTd>
															<HtmlTd class='max-w-[220px] px-4 py-3' nowrap>
																<View
																	class='flex items-center gap-1.5 font-mono text-foreground'
																	accessibilityHint={log().public_model_id}
																	web={{element: 'p'}}
																>
																	<Text class='shrink truncate'>{log().public_model_id || '–'}</Text>
																	<If when={log().gateway_model_id}>
																		<Text
																			class='min-w-auto shrink-0 rounded bg-primary/10 px-1 font-sans text-xs text-primary'
																			testID='log-gateway-model'
																		>
																			{store.getTranslation('developer.models.gateway_badge')}
																		</Text>
																	</If>
																</View>
																<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
																	{translateOr(`developer.logs.type.${log().request_type}`, log().request_type)}
																	<If when={log().streaming}>
																		{' · '}
																		{store.getTranslation('developer.logs.streaming')}
																	</If>
																</Text>
																<If when={log().routed_from_model_id}>
																	<Text class='text-xs text-primary' testID='log-rerouted' web={{element: 'p'}}>
																		{store.getTranslation('developer.logs.rerouted')}
																	</Text>
																</If>
															</HtmlTd>
															<HtmlTd class='max-w-[220px] px-4 py-3' testID='log-served-by' nowrap>
																<If when={log().served_model_id}>
																	<Text
																		class='truncate font-mono text-xs text-foreground'
																		accessibilityHint={log().served_model_id}
																		web={{element: 'p'}}
																	>
																		{log().served_model_id}
																	</Text>
																</If>
																<Text
																	class='truncate text-xs text-muted-foreground'
																	accessibilityHint={log().provider ?? ''}
																	web={{element: 'p'}}
																>
																	{log().provider || '–'}
																</Text>
															</HtmlTd>
															<HtmlTd
																class='max-w-[140px] truncate px-4 py-3 text-muted-foreground'
																accessibilityHint={keyName(log().api_key_id)}
																nowrap
															>
																<Text class='truncate'>{keyName(log().api_key_id)}</Text>
															</HtmlTd>
															<HtmlTd class='px-4 py-3'>
																<Text>
																	<View
																		class={cx(
																			'w-fit inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium',
																			log().status === 'error' ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'
																		)}
																	>
																		<View
																			class={cx(
																				'shrink block h-1.5 w-1.5 rounded-full',
																				log().status === 'error' ? 'bg-destructive' : 'bg-primary'
																			)}
																		/>
																		<Text class='shrink min-w-auto'>
																			{log().status_code
																				? log().status_code
																				: store.getTranslation(`developer.logs.status_${log().status}`)}
																		</Text>
																	</View>
																</Text>
																<If
																	when={log().error_category}
																	else={
																		<If when={log().finish_reason}>
																			<Text
																				class='mt-1 text-xs text-muted-foreground'
																				accessibilityHint={store.getTranslation('developer.logs.finish_reason')}
																				web={{element: 'p'}}
																			>
																				{store.getTranslation(`developer.logs.finish_${log().finish_reason}`)}
																			</Text>
																		</If>
																	}
																>
																	<Text class='mt-1 text-xs text-muted-foreground' web={{element: 'p'}}>
																		{store.getTranslation(`developer.logs.category_${log().error_category}`)}
																	</Text>
																</If>
															</HtmlTd>
															<HtmlTd class='whitespace-nowrap px-4 py-3 text-right tabular-nums text-muted-foreground' nowrap>
																<Text>{formatLatency(log().latency_ms)}</Text>
															</HtmlTd>
															<HtmlTd class='whitespace-nowrap px-4 py-3 text-right tabular-nums text-muted-foreground' nowrap>
																<Text>{formatLatency(log().time_to_first_token_ms)}</Text>
															</HtmlTd>
															<HtmlTd class='whitespace-nowrap px-4 py-3 text-right tabular-nums text-muted-foreground' nowrap>
																<Text>
																	{log().input_tokens.toLocaleString()}
																	{' / '}
																	{log().output_tokens.toLocaleString()}
																</Text>
															</HtmlTd>
															<HtmlTd class='whitespace-nowrap px-4 py-3 text-right tabular-nums text-foreground' nowrap>
																<Text>{formatMoney(log().cost_total)}</Text>
															</HtmlTd>
														</HtmlTr>
													)}
												</Each>
											</HtmlTbody>
										</HtmlTable>
										<View class='flex items-center justify-between border-t border-border px-4 py-2'>
											<ShadButton variant='outline' size='sm' disabled={page.value <= 1} onClick={previousPage}>
												<Text class='shrink min-w-auto'>{store.getTranslation('common.previous')}</Text>
											</ShadButton>
											<Text class='shrink min-w-auto text-xs text-muted-foreground'>{page.value}</Text>
											<ShadButton variant='outline' size='sm' disabled={!hasMore.value} onClick={nextPage}>
												<Text class='shrink min-w-auto'>{store.getTranslation('common.next')}</Text>
											</ShadButton>
										</View>
									</WideScroll>
								}
							>
								<View class='flex flex-col items-center gap-2 rounded-lg border border-dashed border-border bg-card py-16 text-center'>
									<ScrollText class='h-8 w-8 text-muted-foreground opacity-60' accessibilityElementsHidden />
									<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
										{store.getTranslation('developer.logs.empty_title')}
									</Text>
									<Text class='shrink max-w-sm text-sm text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('developer.logs.empty')}
									</Text>
								</View>
							</If>
						}
					>
						<View class='flex flex-col items-center gap-3 rounded-lg border border-border bg-card py-12 text-center' role='alert'>
							<AlertTriangle class='h-8 w-8 text-destructive' accessibilityElementsHidden />
							<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
								{store.getTranslation('developer.logs.load_error')}
							</Text>
							<ShadButton variant='outline' onClick={reload}>
								<Text class='shrink min-w-auto'>{store.getTranslation('common.refresh')}</Text>
							</ShadButton>
						</View>
					</If>
				}
			>
				<View class='block space-y-2'>
					<Each of={each(5)} key={n => n}>
						{n => <ShadSkeleton class='h-12 w-full' />}
					</Each>
				</View>
			</If>
		</View>
	);
}
