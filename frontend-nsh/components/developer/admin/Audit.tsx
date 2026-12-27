import {cx} from '../../../lib/utils';
import {View, Text, Scroll} from 'nsh';
import {allKeys, each, unref} from '../../../lib/vue';
import {WideScroll, HtmlTable, HtmlCaption, HtmlThead, HtmlTr, HtmlTh, HtmlTbody, HtmlTd} from '../../../ui/html';
import {ShadLabel, ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem, ShadInput, ShadButton, ShadSkeleton, ShadBadge} from '../../../ui';
import {RefreshCw} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useGatewayAdminStore} from '../../../stores/gatewayAdminStore';
import {AUDIT_CATEGORIES} from '../../../../frontend/types/gatewayAdmin';
import type {AuditCategory, AuditEntry} from '../../../../frontend/types/gatewayAdmin';
import {ref, onMounted} from '../../../lib/vue';
import {useAsyncAction} from '../../../composables/useAsyncAction';
import {formatDateTime} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function DeveloperAdminAudit(props: ComponentProps) {
	const store = useMainStore();
	const admin = useGatewayAdminStore();

	const entries = ref<AuditEntry[]>([]);
	const hasMore = ref(false);
	const page = ref(1);
	const {loading, run} = useAsyncAction();
	const categoryFilter = ref('all');
	const fromFilter = ref('');
	const toFilter = ref('');

	function changes(entry: AuditEntry): string {
		return JSON.stringify({before: entry.before, after: entry.after}, null, 1);
	}

	async function load() {
		await run(
			async () => {
				const result = await admin.listAudit(
					{
						category: categoryFilter.value === 'all' ? null : (categoryFilter.value as AuditCategory),
						from: fromFilter.value ? new Date(`${fromFilter.value}T00:00:00`).toISOString() : null,
						to: toFilter.value ? new Date(`${toFilter.value}T23:59:59`).toISOString() : null,
					},
					page.value
				);
				entries.value = result.items;
				hasMore.value = result.has_more;
			},
			null,
			'developer.admin.audit.load_error'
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

	onMounted(load);

	return (
		<View class='shrink min-w-auto block space-y-4'>
			<View class='grid grid-cols-1 gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-4'>
				<View class='shrink block space-y-1.5'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.admin.audit.category')}</Text>
					</ShadLabel>
					<ShadSelect
						modelValue={categoryFilter.value}
						onUpdateModelValue={allKeys(($value: any) => {
							categoryFilter.value = $value;
						}, reload)}
					>
						<ShadSelectTrigger class='w-full'>
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem value='all'>
								<Text>{store.getTranslation('developer.admin.audit.all_categories')}</Text>
							</ShadSelectItem>
							<Each of={each(AUDIT_CATEGORIES)} key={category => category}>
								{category => (
									<ShadSelectItem value={category()}>
										<Text>{store.getTranslation(`developer.admin.audit.category_${category()}`)}</Text>
									</ShadSelectItem>
								)}
							</Each>
						</ShadSelectContent>
					</ShadSelect>
				</View>
				<View class='shrink block space-y-1.5'>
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
				</View>
				<View class='shrink block space-y-1.5'>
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
				</View>
				<View class='shrink flex items-end justify-end'>
					<ShadButton variant='outline' size='sm' onClick={reload}>
						<RefreshCw class='h-3.5 w-3.5' />
						<Text class='shrink min-w-auto'>{store.getTranslation('common.refresh')}</Text>
					</ShadButton>
				</View>
			</View>
			<If
				when={unref(loading)}
				else={
					<If
						when={!entries.value.length}
						else={
							<WideScroll class='rounded-lg border border-border bg-card' contentClass='block'>
								<HtmlTable class='w-full min-w-[900px] text-sm'>
									<HtmlCaption class={cx('sr-only')}>
										<Text>{store.getTranslation('developer.admin.audit.action')}</Text>
									</HtmlCaption>
									<HtmlThead>
										<HtmlTr class='border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground'>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.logs.time')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.audit.actor')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.audit.action')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.audit.target')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.reason')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.audit.changes')}</Text>
											</HtmlTh>
										</HtmlTr>
									</HtmlThead>
									<HtmlTbody>
										<Each of={each(entries.value)} key={entry => entry.id}>
											{entry => (
												<HtmlTr class='border-b border-border/60 align-top last:border-b-0'>
													<HtmlTd class='whitespace-nowrap px-4 py-3 text-muted-foreground' nowrap>
														<Text>{formatDateTime(entry().created_at)}</Text>
													</HtmlTd>
													<HtmlTd class='px-4 py-3 text-foreground'>
														<Text>{entry().actor_username ?? '–'}</Text>
													</HtmlTd>
													<HtmlTd class='px-4 py-3'>
														<Text>
															<ShadBadge variant='secondary'>
																<Text class='shrink min-w-auto'>
																	{store.getTranslation(`developer.admin.audit.category_${entry().category}`)}
																</Text>
															</ShadBadge>
														</Text>
														<Text class='mt-1 font-mono text-xs text-muted-foreground' web={{element: 'p'}}>
															{entry().event}
														</Text>
													</HtmlTd>
													<HtmlTd class='px-4 py-3 text-muted-foreground'>
														<Text>{entry().target_label ?? entry().target_id ?? '–'}</Text>
													</HtmlTd>
													<HtmlTd class='max-w-[200px] px-4 py-3 text-muted-foreground'>
														<Text>{entry().reason ?? '–'}</Text>
													</HtmlTd>
													<HtmlTd class='px-4 py-3'>
														<If when={entry().before || entry().after} else={<Text class='text-muted-foreground'>{'–'}</Text>}>
															<WideScroll
																class={cx('font-mono max-w-[320px] whitespace-pre-wrap break-words text-xs text-muted-foreground')}
																contentClass='block'
															>
																<Text>{changes(entry())}</Text>
															</WideScroll>
														</If>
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
							{store.getTranslation('developer.admin.audit.empty')}
						</Text>
					</If>
				}
			>
				<View class='block space-y-2'>
					<Each of={each(5)} key={n => n}>
						{n => <ShadSkeleton class='h-14 w-full' />}
					</Each>
				</View>
			</If>
		</View>
	);
}
