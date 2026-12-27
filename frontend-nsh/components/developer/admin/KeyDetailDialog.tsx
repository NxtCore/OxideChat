import {View, Text} from 'nsh';
import {useEmit, each, unref} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadSkeleton, ShadBadge} from '../../../ui';
import {useMainStore} from '../../../stores';
import {useGatewayAdminStore} from '../../../stores/gatewayAdminStore';
import {formatMoney} from '../../../utils/format';
import type {DeveloperKeyRule} from '../../../../frontend/types/developer';
import type {AdminKeyDetail, AdminRequestLog} from '../../../../frontend/types/gatewayAdmin';
import {ref, watch} from '../../../lib/vue';
import {useAsyncAction} from '../../../composables/useAsyncAction';
import {formatDateTime} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function DeveloperAdminKeyDetailDialog(props: {open: boolean; keyId: string | null} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const admin = useGatewayAdminStore();
	const detail = ref<AdminKeyDetail | null>(null);
	const requests = ref<AdminRequestLog[]>([]);
	const {loading, run} = useAsyncAction();

	function concurrency(value: number | null): string {
		return value === null ? store.getTranslation('developer.admin.detail.no_cap') : store.getTranslation('developer.admin.detail.cap', {count: value});
	}

	function ruleText(rule: DeveloperKeyRule): string {
		return store.getTranslation('developer.admin.detail.rule', {
			capacity: rule.capacity,
			metric: store.getTranslation(`developer.limits.metric_${rule.metric}`),
			period: rule.refill_period_seconds,
			route: store.getTranslation(`developer.limits.class_${rule.route_class}`),
		});
	}

	watch(
		() => props.open,
		async value => {
			if (!value || !props.keyId) return;
			detail.value = null;
			requests.value = [];
			const loaded = await run(
				async () => {
					const [loaded, logs] = await Promise.all([admin.getKey(props.keyId), admin.keyRequests(props.keyId)]);
					detail.value = loaded;
					requests.value = logs.items;
				},
				null,
				'developer.admin.detail.load_error'
			);
			if (!loaded) emit('update:open', false);
		}
	);

	return (
		<ShadDialog
			open={props.open}
			onUpdateOpen={($event: any) => {
				emit('update:open', $event);
			}}
		>
			<ShadDialogContent class='max-h-[90dvh] overflow-y-auto sm:max-w-[720px]'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation('developer.admin.detail.title', {name: detail.value?.key.name ?? ''})}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation('developer.admin.detail.description')}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<If
					when={unref(loading)}
					else={
						<If when={detail.value}>
							<View class='block space-y-5 py-2 text-sm'>
								<View class='grid grid-cols-2 gap-3 sm:grid-cols-3' web={{element: 'section'}}>
									<View class='shrink block'>
										<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('developer.admin.keys.owner')}
										</Text>
										<Text class='text-foreground' web={{element: 'p'}}>
											{detail.value.key.owner_username ?? store.getTranslation('developer.service.badge')}
										</Text>
									</View>
									<View class='shrink block'>
										<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('developer.admin.keys.team')}
										</Text>
										<Text class='text-foreground' web={{element: 'p'}}>
											{detail.value.key.team_name}
										</Text>
									</View>
									<View class='shrink block min-w-0'>
										<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('developer.admin.keys.key')}
										</Text>
										<Text class={cx('break-all font-mono text-foreground')} web={{element: 'p'}}>
											{detail.value.key.key_prefix}
											{'…'}
											{detail.value.key.last_four}
										</Text>
									</View>
									<View class='shrink block'>
										<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('developer.admin.keys.status')}
										</Text>
										<Text>
											<ShadBadge variant='secondary'>
												<Text class='shrink min-w-auto'>{store.getTranslation(`developer.status.${detail.value.key.status}`)}</Text>
											</ShadBadge>
										</Text>
									</View>
									<View class='shrink block'>
										<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('developer.admin.keys.expires')}
										</Text>
										<Text class='text-foreground' web={{element: 'p'}}>
											{formatDateTime(detail.value.key.expires_at)}
										</Text>
									</View>
									<View class='shrink block'>
										<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('developer.admin.keys.last_used')}
										</Text>
										<Text class='text-foreground' web={{element: 'p'}}>
											{formatDateTime(detail.value.key.last_used_at)}
										</Text>
									</View>
								</View>
								<View class='block space-y-2' web={{element: 'section'}}>
									<Text class='font-medium text-foreground' role='header' accessibilityLevel={3}>
										{store.getTranslation('developer.admin.detail.limits')}
									</Text>
									<If when={!detail.value.team_gateway_enabled}>
										<Text class='text-destructive' web={{element: 'p'}}>
											{store.getTranslation('developer.admin.detail.team_disabled')}
										</Text>
									</If>
									<View class='grid grid-cols-1 gap-3 sm:grid-cols-2'>
										<View class='shrink block rounded-md border border-border p-3'>
											<Text class='mb-1 text-xs text-muted-foreground' web={{element: 'p'}}>
												{store.getTranslation('developer.admin.detail.team_limits')}
											</Text>
											<Text class='text-foreground' web={{element: 'p'}}>
												{concurrency(detail.value.team_max_concurrent_requests)}
											</Text>
											<Each of={each(detail.value.team_rules)} key={rule => rule.id}>
												{rule => (
													<Text class='text-muted-foreground' web={{element: 'p'}}>
														{ruleText(rule())}
													</Text>
												)}
											</Each>
										</View>
										<View class='shrink block rounded-md border border-border p-3'>
											<Text class='mb-1 text-xs text-muted-foreground' web={{element: 'p'}}>
												{store.getTranslation('developer.admin.detail.key_limits')}
											</Text>
											<Text class='text-foreground' web={{element: 'p'}}>
												{concurrency(detail.value.key.max_concurrent_requests)}
											</Text>
											<Each of={each(detail.value.key_rules)} key={rule => rule.id}>
												{rule => (
													<Text class='text-muted-foreground' web={{element: 'p'}}>
														{ruleText(rule())}
													</Text>
												)}
											</Each>
										</View>
									</View>
								</View>
								<View class='block space-y-2' web={{element: 'section'}}>
									<Text class='font-medium text-foreground' role='header' accessibilityLevel={3}>
										{store.getTranslation('developer.admin.detail.budgets')}
									</Text>
									<If when={!detail.value.budgets.length}>
										<Text class='text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('developer.admin.detail.no_budgets')}
										</Text>
									</If>
									<Each of={each(detail.value.budgets)} key={budget => budget.budget.name}>
										{budget => (
											<Text class='text-foreground' web={{element: 'p'}}>
												{budget().budget.name}
												{': '}
												{formatMoney(budget().spent)}
												{' / '}
												{formatMoney(budget().amount)}{' '}
												<If when={budget().exhausted}>
													<Text class='text-destructive'>
														{'('}
														{store.getTranslation('developer.admin.detail.exhausted')}
														{')'}
													</Text>
												</If>
											</Text>
										)}
									</Each>
								</View>
								<View class='block space-y-2' web={{element: 'section'}}>
									<Text class='font-medium text-foreground' role='header' accessibilityLevel={3}>
										{store.getTranslation('developer.admin.detail.usage')}
									</Text>
									<View class='grid grid-cols-2 gap-3 sm:grid-cols-4'>
										<View class='shrink block'>
											<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
												{store.getTranslation('developer.admin.detail.requests')}
											</Text>
											<Text class='tabular-nums text-foreground' web={{element: 'p'}}>
												{detail.value.usage.total_requests.toLocaleString()}
											</Text>
										</View>
										<View class='shrink block'>
											<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
												{store.getTranslation('developer.admin.detail.errors')}
											</Text>
											<Text class='tabular-nums text-foreground' web={{element: 'p'}}>
												{detail.value.usage.error_requests.toLocaleString()}
											</Text>
										</View>
										<View class='shrink block'>
											<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
												{store.getTranslation('developer.admin.detail.tokens')}
											</Text>
											<Text class='tabular-nums text-foreground' web={{element: 'p'}}>
												{detail.value.usage.input_tokens.toLocaleString()}
												{' / '}
												{detail.value.usage.output_tokens.toLocaleString()}
											</Text>
										</View>
										<View class='shrink block'>
											<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
												{store.getTranslation('developer.admin.detail.cost')}
											</Text>
											<Text class='tabular-nums text-foreground whitespace-nowrap' web={{element: 'p'}}>
												{formatMoney(detail.value.usage.cost_total)}
											</Text>
										</View>
									</View>
								</View>
								<View class='block space-y-2' web={{element: 'section'}}>
									<Text class='font-medium text-foreground' role='header' accessibilityLevel={3}>
										{store.getTranslation('developer.admin.detail.recent')}
									</Text>
									<If when={!requests.value.length}>
										<Text class='text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('developer.admin.detail.no_requests')}
										</Text>
									</If>
									<Each of={each(requests.value)} key={log => log.id}>
										{log => (
											<View class='flex items-center justify-between gap-3 border-b border-border/60 py-1.5 last:border-b-0'>
												<Text class='shrink truncate font-mono text-xs text-foreground'>{log().public_model_id || '–'}</Text>
												<Text class={cx('min-w-auto shrink-0 text-xs', log().status === 'error' ? 'text-destructive' : 'text-muted-foreground')}>
													{log().status_code ?? store.getTranslation(`developer.logs.status_${log().status}`)}
												</Text>
												<Text class='min-w-auto shrink-0 text-xs text-muted-foreground'>{formatDateTime(log().created_at)}</Text>
											</View>
										)}
									</Each>
								</View>
							</View>
						</If>
					}
				>
					<View class='grid grid-cols-2 gap-3 py-2 sm:grid-cols-3'>
						<Each of={each(6)} key={n => n}>
							{n => <ShadSkeleton class='h-10 w-full' />}
						</Each>
					</View>
				</If>
			</ShadDialogContent>
		</ShadDialog>
	);
}
