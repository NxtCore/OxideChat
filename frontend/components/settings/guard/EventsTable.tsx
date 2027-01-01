import {View, Text, Scroll} from 'nsh';
import {each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlForm, WideScroll} from '../../../ui/html';
import SettingsGuardScoreBar from './ScoreBar';
import ConfigFileBadge from '../ConfigFileBadge';
import {
	ShadLabel,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadButton,
	ShadInput,
	ShadSkeleton,
	ShadTable,
	ShadTableHeader,
	ShadTableRow,
	ShadTableHead,
	ShadTableBody,
	ShadTableCell,
} from '../../../ui';
import {RefreshCw} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useGuardStore} from '../../../stores/guardStore';
import {ADMIN_GUARD_EDIT, ADMIN_GUARD_VIEW} from '../../../../legacy/types/generated/permissions';
import type {GuardSettings} from '../../../../legacy/types/generated/GuardSettings';
import type {GuardEvent} from '../../../../legacy/types/generated/GuardEvent';
import type {Page} from '../../../../legacy/types/generated/Page';
import {computed, reactive, ref, watch, onMounted} from '../../../lib/vue';
import {useNuxtApp} from '../../../lib/nuxt';
import {useConfigFile} from '../../../composables/useConfigFile';
import {errorMessage, formatDateTime, formatCost} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsGuardEventsTable(props: {ruleId?: string} & ComponentProps) {
	const COLUMNS = ['time', 'rule', 'subject', 'score', 'action', 'reason', 'model', 'latency', 'cost'] as const;
	const ACTION_CLASSES: Record<string, string> = {
		block: 'bg-destructive/10 text-destructive',
		log_only: 'bg-primary/10 text-primary',
		reroute: 'bg-primary/10 text-primary',
	};

	const store = useMainStore();
	const guardStore = useGuardStore();
	const t = (key: string) => store.getTranslation(`guard.settings.events.${key}`);
	const canViewRules = computed(() => !props.ruleId && store.hasPermission(ADMIN_GUARD_VIEW));

	const filters = reactive({rule_id: props.ruleId ?? 'any', matched: 'any', mode: 'any'});
	const events = ref<GuardEvent[]>([]);
	const hasMore = ref(false);
	const loading = ref(false);
	const configFile = useConfigFile();
	const retentionManaged = computed(() => configFile.manages('guard_event_retention_days'));
	const canEdit = computed(() => store.hasPermission(ADMIN_GUARD_EDIT) && !retentionManaged.value);
	const settings = ref<GuardSettings | null>(null);
	const retentionDays = ref(0);
	const savingRetention = ref(false);

	async function loadSettings() {
		settings.value = await useNuxtApp().$customFetch<GuardSettings>('/api/v1/admin/guard/settings');
		retentionDays.value = settings.value.retention_days;
	}

	async function saveRetention() {
		savingRetention.value = true;
		try {
			settings.value = await useNuxtApp().$customFetch<GuardSettings>('/api/v1/admin/guard/settings', {method: 'PUT', body: {retention_days: retentionDays.value}});
			retentionDays.value = settings.value.retention_days;
			store.toast(store.getTranslation('guard.settings.events.retention_saved', {days: String(settings.value.retention_days)}), {type: 'success'});
		} catch (e: any) {
			store.toast(t('retention_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			savingRetention.value = false;
		}
	}

	const wouldAct = (event: GuardEvent) => event.mode === 'monitor' && event.action !== 'none';

	let requestCounter = 0;

	async function load(more: boolean) {
		const request = ++requestCounter;
		loading.value = true;
		const last = more ? events.value.at(-1) : undefined;
		const query = {
			...Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== 'any')),
			...(last ? {before: last.created_at, before_id: last.id} : {}),
		};
		try {
			const page = await useNuxtApp().$customFetch<Page<GuardEvent>>('/api/v1/admin/guard/events', {query});
			if (request !== requestCounter) return;
			events.value = more ? [...events.value, ...page.items] : page.items;
			hasMore.value = page.has_more;
		} catch (e: any) {
			if (request === requestCounter) store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			if (request === requestCounter) loading.value = false;
		}
	}

	watch(filters, () => load(false));
	onMounted(() => {
		if (canViewRules.value) guardStore.ensureRules().catch(() => {});
		load(false);
		if (!props.ruleId) {
			configFile.load();
			loadSettings().catch(() => {});
		}
	});

	return (
		<View class='shrink min-w-auto block space-y-4' testID='guard-events'>
			<View class='flex flex-wrap items-end gap-3'>
				<If when={canViewRules.value}>
					<View class='shrink block w-full space-y-1.5 sm:w-56'>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{t('filter_rule')}</Text>
						</ShadLabel>
						<ShadSelect
							modelValue={filters.rule_id}
							onUpdateModelValue={($value: any) => {
								filters.rule_id = $value;
							}}
						>
							<ShadSelectTrigger class='w-full' testID='guard-events-rule'>
								<ShadSelectValue />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<ShadSelectItem value='any'>
									<Text>{t('any')}</Text>
								</ShadSelectItem>
								<Each of={each(guardStore.rules)} key={rule => rule.id}>
									{rule => (
										<ShadSelectItem value={rule().id}>
											<Text>{rule().name}</Text>
										</ShadSelectItem>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
					</View>
				</If>
				<View class='shrink block w-full space-y-1.5 sm:w-44'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{t('filter_result')}</Text>
					</ShadLabel>
					<ShadSelect
						modelValue={filters.matched}
						onUpdateModelValue={($value: any) => {
							filters.matched = $value;
						}}
					>
						<ShadSelectTrigger class='w-full' testID='guard-events-matched'>
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem value='any'>
								<Text>{t('any')}</Text>
							</ShadSelectItem>
							<ShadSelectItem value='true'>
								<Text>{t('matched')}</Text>
							</ShadSelectItem>
							<ShadSelectItem value='false'>
								<Text>{t('not_matched')}</Text>
							</ShadSelectItem>
						</ShadSelectContent>
					</ShadSelect>
				</View>
				<View class='shrink block w-full space-y-1.5 sm:w-44'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{t('filter_mode')}</Text>
					</ShadLabel>
					<ShadSelect
						modelValue={filters.mode}
						onUpdateModelValue={($value: any) => {
							filters.mode = $value;
						}}
					>
						<ShadSelectTrigger class='w-full' testID='guard-events-mode'>
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem value='any'>
								<Text>{t('any')}</Text>
							</ShadSelectItem>
							<Each of={each(['enforce', 'monitor'])} key={mode => mode}>
								{mode => (
									<ShadSelectItem value={mode()}>
										<Text>{store.getTranslation(`guard.settings.mode.${mode()}`)}</Text>
									</ShadSelectItem>
								)}
							</Each>
						</ShadSelectContent>
					</ShadSelect>
				</View>
				<ShadButton
					variant='outline'
					size='icon'
					accessibilityLabel={t('refresh')}
					testID='guard-events-refresh'
					onClick={() => {
						load(false);
					}}
				>
					<RefreshCw class={cx('h-4 w-4', loading.value ? 'animate-spin' : '')} />
				</ShadButton>
			</View>
			<If when={settings.value && !props.ruleId}>
				<HtmlForm
					class='flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-card px-4 py-3'
					testID='guard-retention'
					onSubmit={saveRetention}
				>
					<View class='block min-w-0 flex-1 basis-60'>
						<View class='flex flex-wrap items-center gap-2'>
							<ShadLabel for='guard-retention-days'>
								<Text class='shrink min-w-auto'>{t('retention')}</Text>
							</ShadLabel>
							<If when={retentionManaged.value}>
								<ConfigFileBadge />
							</If>
						</View>
						<Text class='mt-0.5 text-xs text-muted-foreground' web={{element: 'p'}}>
							{t('retention_hint')}
						</Text>
					</View>
					<View class='shrink min-w-auto flex items-center gap-2'>
						<ShadInput
							class='w-24'
							id='guard-retention-days'
							modelValue={retentionDays.value}
							onUpdateModelValue={($value: any) => {
								retentionDays.value = $value === '' ? '' : Number($value);
							}}
							type='number'
							min='7'
							max='3650'
							disabled={!canEdit.value}
							testID='guard-retention-days'
						/>
						<Text class='shrink min-w-auto text-sm text-muted-foreground'>{t('retention_days')}</Text>
						<If when={canEdit.value}>
							<ShadButton
								type='submit'
								variant='outline'
								disabled={savingRetention.value || retentionDays.value === settings.value.retention_days}
								testID='guard-retention-save'
							>
								<Text class='shrink min-w-auto'>{t('retention_save')}</Text>
							</ShadButton>
						</If>
					</View>
				</HtmlForm>
			</If>
			<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
				{t('privacy_note')}
			</Text>
			<If
				when={loading.value && events.value.length === 0}
				else={
					<If
						when={events.value.length === 0}
						else={
							<WideScroll class='rounded-lg border border-border' contentClass='block'>
								<ShadTable>
									<ShadTableHeader>
										<ShadTableRow>
											<Each of={each(COLUMNS)} key={column => column}>
												{column => (
													<ShadTableHead>
														<Text>{t(`column.${column()}`)}</Text>
													</ShadTableHead>
												)}
											</Each>
										</ShadTableRow>
									</ShadTableHeader>
									<ShadTableBody>
										<Each of={each(events.value)} key={event => event.id}>
											{event => (
												<ShadTableRow testID='guard-event-row' data-matched={event().matched}>
													<ShadTableCell class='whitespace-nowrap text-xs'>
														<Text>{formatDateTime(event().created_at)}</Text>
													</ShadTableCell>
													<ShadTableCell class='text-sm'>
														<Text>{event().rule_name ?? t('deleted_rule')}</Text>
														<Text class='block text-xs text-muted-foreground'>
															{store.getTranslation(`guard.settings.mode.${event().mode}`)}
															{' · v'}
															{event().rule_version}
														</Text>
													</ShadTableCell>
													<ShadTableCell class='text-sm'>
														<Text>{event().user_label ?? event().api_key_name ?? '–'}</Text>
														<If when={event().team_name}>
															<Text class='block text-xs text-muted-foreground'>{event().team_name}</Text>
														</If>
													</ShadTableCell>
													<ShadTableCell class='min-w-40'>
														<If when={event().score !== null} else={<Text class='text-xs text-muted-foreground'>{'–'}</Text>}>
															<SettingsGuardScoreBar score={event().score} threshold={null} />
														</If>
														<Text class='min-h-6 pt-0.5'>
															<If when={event().label}>
																<Text class='mt-1 inline-block rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground'>
																	{event().label}
																</Text>
															</If>
														</Text>
													</ShadTableCell>
													<ShadTableCell>
														<Text class='min-h-6 pt-0.5'>
															<Text
																class={cx(
																	'rounded-full px-2 py-0.5 text-xs',
																	wouldAct(event())
																		? 'bg-muted text-muted-foreground'
																		: (ACTION_CLASSES[event().action] ?? 'bg-muted text-muted-foreground')
																)}
																testID='guard-event-action'
															>
																{t(wouldAct(event()) ? `action_would.${event().action}` : `action.${event().action}`)}
															</Text>
														</Text>
													</ShadTableCell>
													<ShadTableCell class='max-w-72 text-xs text-muted-foreground'>
														<Text>
															<If when={event().error} else={<Text>{event().reason ?? '–'}</Text>}>
																<Text class='text-destructive'>{event().error}</Text>
															</If>
														</Text>
													</ShadTableCell>
													<ShadTableCell class='whitespace-nowrap text-xs'>
														<Text>{event().model_name ?? '–'}</Text>
													</ShadTableCell>
													<ShadTableCell class='whitespace-nowrap text-xs'>
														<Text>
															{event().latency_ms}
															{' ms'}
														</Text>
													</ShadTableCell>
													<ShadTableCell class='whitespace-nowrap text-xs'>
														<Text>{event().cost === null ? '–' : formatCost(event().cost)}</Text>
													</ShadTableCell>
												</ShadTableRow>
											)}
										</Each>
									</ShadTableBody>
								</ShadTable>
							</WideScroll>
						}
					>
						<Text class='rounded-xl border border-dashed border-border px-6 py-12 text-center text-sm text-muted-foreground' testID='guard-events-empty'>
							{t('empty')}
						</Text>
					</If>
				}
			>
				<View class='block space-y-2' testID='guard-events-loading'>
					<Each of={each(5)} key={n => n}>
						{n => <ShadSkeleton class='h-12 w-full' />}
					</Each>
				</View>
			</If>
			<If when={hasMore.value}>
				<View class='flex justify-center'>
					<ShadButton
						variant='outline'
						disabled={loading.value}
						testID='guard-events-more'
						onClick={() => {
							load(true);
						}}
					>
						<Text class='shrink min-w-auto'>{t('more')}</Text>
					</ShadButton>
				</View>
			</If>
		</View>
	);
}
