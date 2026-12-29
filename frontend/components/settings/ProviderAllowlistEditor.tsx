import {View, Text} from 'nsh';
import {useEmit, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import {ShadBadge, ShadButton} from '../../ui';
import {ChevronRight, RefreshCw} from '../../lib/icons';
import {useMainStore} from '../../stores';
import type {ProviderKind} from '../../../legacy/types/generated/ProviderKind';
import type {UpstreamGatewayResponse} from '../../../legacy/types/generated/UpstreamGatewayResponse';
import type {UpstreamSyncResponse} from '../../../legacy/types/generated/UpstreamSyncResponse';
import UpstreamProviderPicker from './UpstreamProviderPicker';
import {useState} from '../../lib/nuxt';
import {ref, computed, onMounted} from '../../lib/vue';
import {gatewayName, withAllowlist} from '../../../legacy/utils/providerRouting';
import {syncUpstreamProviders, upstreamProviders} from '../../composables/api/app';
import {errorMessage, formatDateTime} from '../../utils/format';
import {inflight} from '../../../legacy/utils/inflight';
import type {ProviderAllowlists} from '../../../legacy/utils/providerRouting';
import type {ComponentProps} from '../../lib/vue';

export default function SettingsProviderAllowlistEditor(
	props: {modelValue: ProviderAllowlists; within?: ProviderAllowlists | null; disabled?: boolean; canSync?: boolean; testId: string} & ComponentProps
) {
	const emit = useEmit(props);

	const store = useMainStore();
	const loadedGateways = useState<UpstreamGatewayResponse[] | null>('upstream-gateways', () => null);
	const opened = ref<ProviderKind[]>([]);
	const syncing = ref(false);
	const failed = ref<ProviderKind[]>([]);

	const loaded = computed(() => loadedGateways.value != null);

	const gateways = computed<UpstreamGatewayResponse[]>(() => {
		const list = [...(loadedGateways.value ?? [])];
		const kinds = new Set([...Object.keys(props.modelValue), ...Object.keys(props.within ?? {})] as ProviderKind[]);
		for (const kind of kinds) {
			if (!list.some(gateway => gateway.kind === kind)) list.push({kind, provider_id: null, synced_at: null, providers: []});
		}
		return list.sort((a, b) => gatewayName(a.kind).localeCompare(gatewayName(b.kind)));
	});

	function slug(kind: ProviderKind) {
		return kind.toLowerCase();
	}

	function isOpen(kind: ProviderKind) {
		return opened.value.includes(kind) || (loaded.value && gateways.value.length === 1);
	}

	function setOpen(kind: ProviderKind, open: boolean) {
		opened.value = open ? [...opened.value, kind] : opened.value.filter(value => value !== kind);
	}

	function status(kind: ProviderKind) {
		const allowed = props.modelValue[kind];
		if (!allowed) return store.getTranslation('settings.provider_allowlist.all_allowed');
		return store.getTranslation('settings.provider_allowlist.count_allowed', {count: allowed.length});
	}

	async function sync() {
		syncing.value = true;
		try {
			const result = await syncUpstreamProviders<UpstreamSyncResponse>();
			loadedGateways.value = result.gateways;
			failed.value = result.failed;
		} catch (error) {
			store.toast(errorMessage(error, store.getTranslation('settings.provider_allowlist.sync_error')), {type: 'error'});
		} finally {
			syncing.value = false;
		}
	}

	onMounted(() =>
		inflight('upstream-gateways', async () => {
			if (loadedGateways.value) return;
			try {
				loadedGateways.value = await upstreamProviders<UpstreamGatewayResponse>();
			} catch (error) {
				store.toast(errorMessage(error, store.getTranslation('settings.provider_allowlist.load_error')), {type: 'error'});
			}
		})
	);

	return (
		<View class='shrink min-w-auto block space-y-2' testID={props.testId}>
			<If when={loaded.value && !gateways.value.length}>
				<Text class='text-xs text-muted-foreground' testID={`${props.testId}-no-gateways`} web={{element: 'p'}}>
					{store.getTranslation('settings.provider_allowlist.no_gateways')}
				</Text>
			</If>
			<Each of={each(gateways.value)} key={gateway => gateway.kind}>
				{gateway => (
					<View class='block rounded-md border border-border'>
						<HtmlButton
							class='flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-accent/50'
							type='button'
							testID={`${props.testId}-gateway-${slug(gateway().kind)}`}
							onClick={() => {
								setOpen(gateway().kind, !isOpen(gateway().kind));
							}}
							accessibilityState={{expanded: isOpen(gateway().kind)}}
						>
							<ChevronRight class={cx('h-4 w-4 shrink-0 text-muted-foreground transition-transform', {'rotate-90': isOpen(gateway().kind)})} />
							<Text class='min-w-auto flex-1 text-sm font-medium'>{gatewayName(gateway().kind)}</Text>
							<ShadBadge
								variant={props.modelValue[gateway().kind] ? 'default' : 'secondary'}
								testID={`${props.testId}-gateway-${slug(gateway().kind)}-status`}
							>
								<Text class='shrink min-w-auto'>{status(gateway().kind)}</Text>
							</ShadBadge>
						</HtmlButton>
						<If when={isOpen(gateway().kind)}>
							<View class='block space-y-3 border-t border-border p-3'>
								<View class='flex items-start justify-between gap-3 text-xs text-muted-foreground'>
									<View class='shrink min-w-auto block space-y-1'>
										<Text testID={`${props.testId}-${slug(gateway().kind)}-synced`} web={{element: 'p'}}>
											{gateway().synced_at
												? store.getTranslation('settings.provider_allowlist.synced_at', {time: formatDateTime(gateway().synced_at)})
												: store.getTranslation('settings.provider_allowlist.not_synced')}
										</Text>
										<If when={failed.value.includes(gateway().kind)}>
											<Text class='text-destructive' web={{element: 'p'}}>
												{store.getTranslation('settings.provider_allowlist.sync_failed', {gateway: gatewayName(gateway().kind)})}
											</Text>
										</If>
									</View>
									<If when={props.canSync && gateway().provider_id}>
										<ShadButton
											class='shrink-0'
											variant='outline'
											size='sm'
											disabled={syncing.value || props.disabled}
											testID={`${props.testId}-${slug(gateway().kind)}-sync`}
											onClick={sync}
										>
											<RefreshCw class={cx('h-3.5 w-3.5', {'animate-spin': syncing.value})} />
											<Text class='shrink min-w-auto'>{store.getTranslation('settings.provider_allowlist.sync')}</Text>
										</ShadButton>
									</If>
								</View>
								<UpstreamProviderPicker
									modelValue={props.modelValue[gateway().kind] ?? null}
									providers={gateway().providers}
									within={props.within?.[gateway().kind] ?? null}
									disabled={props.disabled}
									testId={`${props.testId}-${slug(gateway().kind)}`}
									onUpdateModelValue={($event: any) => {
										emit('update:modelValue', withAllowlist(props.modelValue, gateway().kind, $event));
									}}
								/>
							</View>
						</If>
					</View>
				)}
			</Each>
		</View>
	);
}
