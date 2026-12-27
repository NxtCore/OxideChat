import {View, Text} from 'nsh';
import {each, Dynamic, unref} from '../../../lib/vue';
import {ShadLabel, ShadInput, ShadButton, ShadSkeleton} from '../../../ui';
import {Clock, Gauge, RefreshCw} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useGatewayAdminStore} from '../../../stores/gatewayAdminStore';
import {formatMoney} from '../../../utils/format';
import type {GatewayEvent} from '../../../../frontend/types/gatewayAdmin';
import {ref, onMounted} from '../../../lib/vue';
import {useAsyncAction} from '../../../composables/useAsyncAction';
import type {ComponentProps} from '../../../lib/vue';

export default function DeveloperAdminEvents(props: ComponentProps) {
	const store = useMainStore();
	const admin = useGatewayAdminStore();

	const events = ref<GatewayEvent[]>([]);
	const {loading, run} = useAsyncAction();
	const days = ref(7);
	const threshold = ref(80);

	function detail(event: GatewayEvent): string {
		if (event.kind === 'key_expiring') {
			return store.getTranslation('developer.admin.events.expires_at', {date: new Date(event.expires_at ?? '').toLocaleString(store.base?.language ?? 'en')});
		}
		return store.getTranslation('developer.admin.events.budget_usage', {
			percent: event.percent_used ?? '0',
			spent: formatMoney(event.spent ?? 0),
			amount: formatMoney(event.amount ?? 0),
		});
	}

	async function load() {
		await run(
			async () => {
				events.value = await admin.listEvents(days.value, threshold.value);
			},
			null,
			'developer.admin.events.load_error'
		);
	}

	onMounted(load);

	return (
		<View class='shrink min-w-auto block space-y-4'>
			<View class='grid grid-cols-1 gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-3'>
				<View class='shrink block space-y-1.5'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.admin.events.days')}</Text>
					</ShadLabel>
					<ShadInput
						modelValue={days.value}
						onUpdateModelValue={($value: any) => {
							days.value = $value === '' ? '' : Number($value);
						}}
						type='number'
						min='1'
						max='365'
						onChange={load}
					/>
				</View>
				<View class='shrink block space-y-1.5'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.admin.events.threshold')}</Text>
					</ShadLabel>
					<ShadInput
						modelValue={threshold.value}
						onUpdateModelValue={($value: any) => {
							threshold.value = $value === '' ? '' : Number($value);
						}}
						type='number'
						min='1'
						max='100'
						onChange={load}
					/>
				</View>
				<View class='shrink flex items-end justify-end'>
					<ShadButton variant='outline' size='sm' onClick={load}>
						<RefreshCw class='h-3.5 w-3.5' />
						<Text class='shrink min-w-auto'>{store.getTranslation('common.refresh')}</Text>
					</ShadButton>
				</View>
			</View>
			<If
				when={unref(loading)}
				else={
					<If
						when={!events.value.length}
						else={
							<View class='block rounded-lg border border-border bg-card' web={{element: 'ul'}}>
								<Each of={each(events.value)} key={event => `${event.kind}-${event.subject_id}-${event.percent_used}`}>
									{event => (
										<View
											class='border-b border-border last:border-b-0 flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between'
											web={{element: 'li'}}
										>
											<View class='shrink flex items-center gap-3'>
												<Dynamic class='h-4 w-4 shrink-0 text-muted-foreground' is={event().kind === 'key_expiring' ? Clock : Gauge} />
												<View class='shrink min-w-auto block'>
													<Text class='text-foreground' web={{element: 'p'}}>
														{event().subject_label}
													</Text>
													<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
														{store.getTranslation(`developer.admin.events.kind_${event().kind}`)}
														{' · '}
														{store.getTranslation(`developer.admin.events.subject_${event().subject_type}`)}
													</Text>
												</View>
											</View>
											<Text class='shrink text-sm text-muted-foreground' web={{element: 'p'}}>
												{detail(event())}
											</Text>
										</View>
									)}
								</Each>
							</View>
						}
					>
						<Text class='rounded-lg border border-dashed border-border bg-card py-12 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
							{store.getTranslation('developer.admin.events.empty')}
						</Text>
					</If>
				}
			>
				<View class='block space-y-2'>
					<Each of={each(3)} key={n => n}>
						{n => <ShadSkeleton class='h-12 w-full' />}
					</Each>
				</View>
			</If>
		</View>
	);
}
