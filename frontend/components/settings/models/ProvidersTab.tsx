import {View, Text, Scroll} from 'nsh';
import {useEmit, each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {DisabledArea, WideScroll, HtmlTable, HtmlCaption, HtmlThead, HtmlTr, HtmlTh, HtmlTbody, HtmlTd} from '../../../ui/html';
import SettingsModelsPricingEditor from './PricingEditor';
import {ShadButton, ShadSkeleton} from '../../../ui';
import {Loader2, RotateCw} from '../../../lib/icons';
import type {ModelPricing} from '../../../../legacy/types/generated/ModelPricing';
import {useMainStore} from '../../../stores';
import {ref, computed, watch} from '../../../lib/vue';
import {adminProviderOptions} from '../../../composables/api/models';
import type {ComponentProps} from '../../../lib/vue';

type ProviderRowState = 'user_unavailable' | 'unavailable' | 'available' | 'unknown';

export default function SettingsModelsProvidersTab(
	props: {
		modelId: string;
		active: boolean;
		form: Record<string, any>;
		pricing: ModelPricing | null;
		isPriceManaged: boolean;
	} & ComponentProps
) {
	const emit = useEmit(props);

	const store = useMainStore();

	const providerOptions = ref<Record<string, any> | null>(null);
	const providerOptionsLoading = ref(false);
	const providerOptionsLoaded = ref(false);
	const providerParentUnavailable = computed(() => providerOptions.value?.availability_state === 'USER_UNAVAILABLE');

	const columns = [
		{key: 'provider'},
		{key: 'status'},
		{key: 'quant'},
		{key: 'context', right: true},
		{key: 'price', right: true},
		{key: 'latency', right: true},
		{key: 'throughput', right: true},
		{key: 'uptime', right: true},
	];

	function rowState(opt: Record<string, any>): ProviderRowState {
		if (providerParentUnavailable.value) return 'user_unavailable';
		if (opt.status === null || opt.status === undefined) return 'unknown';
		if (opt.status < 0) return 'unavailable';
		return 'available';
	}

	function rowStateClass(opt: Record<string, any>): string {
		const state = rowState(opt);
		if (state === 'user_unavailable') return 'opacity-50';
		if (state === 'unavailable' || state === 'unknown') return 'text-muted-foreground';
		return '';
	}

	function rowStateBadgeClass(opt: Record<string, any>): string {
		const state = rowState(opt);
		if (state === 'available') return 'bg-success/10 text-success';
		if (state === 'unavailable') return 'bg-destructive/10 text-destructive';
		return 'bg-muted text-muted-foreground';
	}

	function rowStateLabel(opt: Record<string, any>): string {
		return store.getTranslation(`settings.models.editor.row_${rowState(opt)}`);
	}

	function formatPrice(opt: Record<string, any>): string {
		if (opt.price_input == null && opt.price_output == null) return '—';
		const fmt = (v: number | null | undefined) => (v == null ? '—' : '$' + Number(v).toFixed(2));
		return `${fmt(opt.price_input)} / ${fmt(opt.price_output)}`;
	}

	async function loadProviderOptions(force: boolean) {
		providerOptionsLoading.value = true;
		try {
			providerOptions.value = await adminProviderOptions(props.modelId, force);
			providerOptionsLoaded.value = true;
		} catch (e) {
			console.error(e);
			store.toast(store.getTranslation('settings.models.editor.providers_load_error'), {type: 'error'});
		} finally {
			providerOptionsLoading.value = false;
		}
	}

	watch(
		() => props.active,
		active => {
			if (active && !providerOptionsLoaded.value) loadProviderOptions(false);
		}
	);

	return (
		<View class='shrink min-w-auto block space-y-5' classList={props.classList}>
			<View class='flex items-start justify-between gap-3'>
				<View class='shrink min-w-auto block'>
					<Text class='text-base font-semibold text-foreground mb-1' role='header' accessibilityLevel={3}>
						{store.getTranslation('settings.models.editor.providers')}
					</Text>
					<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('settings.models.editor.providers_desc')}
					</Text>
				</View>
				<ShadButton
					class={cx('gap-1.5 flex-shrink-0')}
					variant='outline'
					size='sm'
					disabled={providerOptionsLoading.value}
					onClick={() => {
						loadProviderOptions(true);
					}}
				>
					<If when={providerOptionsLoading.value} else={<RotateCw class='h-3.5 w-3.5' />}>
						<Loader2 class='h-3.5 w-3.5 animate-spin' />
					</If>
					<Text class='shrink min-w-auto'>{store.getTranslation('settings.models.editor.providers_refresh')}</Text>
				</ShadButton>
			</View>
			<If when={providerOptionsLoading.value && !providerOptions.value}>
				<View class='block space-y-2'>
					<Each of={each(4)} key={n => n}>
						{n => <ShadSkeleton class='h-9 w-full' />}
					</Each>
				</View>
			</If>
			<DisabledArea disabled={props.isPriceManaged}>
				<SettingsModelsPricingEditor
					draft={props.form.pricing}
					pricing={props.pricing}
					onRemoveOverride={() => {
						emit('removeOverride');
					}}
				/>
			</DisabledArea>
			<If
				when={!providerOptionsLoading.value && providerParentUnavailable.value}
				else={
					<If
						when={!providerOptionsLoading.value && (!providerOptions.value || providerOptions.value.options.length === 0)}
						else={
							<If when={providerOptions.value}>
								<WideScroll class='rounded-lg border border-border' contentClass='block'>
									<HtmlTable class='w-full text-sm'>
										<HtmlCaption class={cx('sr-only')}>
											<Text>{store.getTranslation('settings.models.editor.providers')}</Text>
										</HtmlCaption>
										<HtmlThead>
											<HtmlTr class='border-b border-border bg-muted/40 text-left text-xs text-muted-foreground'>
												<Each of={each(columns)} key={col => col.key}>
													{col => (
														<HtmlTh class={cx('font-bold px-3 py-2 font-medium', col().right && 'text-right')} scope='col'>
															<Text>{store.getTranslation(`settings.models.editor.provider_col_${col().key}`)}</Text>
														</HtmlTh>
													)}
												</Each>
											</HtmlTr>
										</HtmlThead>
										<HtmlTbody>
											<Each of={each(providerOptions.value.options)} key={opt => opt.id}>
												{opt => (
													<HtmlTr class={cx('border-b border-border/60 last:border-0', rowStateClass(opt()))}>
														<HtmlTd class='px-3 py-2'>
															<Text class='font-medium text-foreground'>{opt().provider_name || opt().provider_slug || '—'}</Text>
															<If when={opt().endpoint_name}>
																<Text class='text-xs text-muted-foreground'>{opt().endpoint_name}</Text>
															</If>
														</HtmlTd>
														<HtmlTd class='px-3 py-2'>
															<Text>
																<View
																	class={cx(
																		'w-fit inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
																		rowStateBadgeClass(opt())
																	)}
																>
																	<Text class='shrink min-w-auto'>{rowStateLabel(opt())}</Text>
																</View>
															</Text>
														</HtmlTd>
														<HtmlTd class='px-3 py-2 text-muted-foreground'>
															<Text>{opt().quantization || '—'}</Text>
														</HtmlTd>
														<HtmlTd class='px-3 py-2 text-right tabular-nums text-muted-foreground'>
															<Text>{opt().context_length ? opt().context_length.toLocaleString() : '—'}</Text>
														</HtmlTd>
														<HtmlTd class='px-3 py-2 text-right tabular-nums text-muted-foreground'>
															<Text>{formatPrice(opt())}</Text>
														</HtmlTd>
														<HtmlTd class='px-3 py-2 text-right tabular-nums text-muted-foreground'>
															<Text>{opt().latency != null ? (opt().latency / 1000).toFixed(2) + 's' : '—'}</Text>
														</HtmlTd>
														<HtmlTd class='px-3 py-2 text-right tabular-nums text-muted-foreground'>
															<Text>{opt().throughput != null ? Math.round(opt().throughput) + ' tps' : '—'}</Text>
														</HtmlTd>
														<HtmlTd class='px-3 py-2 text-right tabular-nums text-muted-foreground'>
															<Text>{opt().uptime != null ? opt().uptime.toFixed(1) + '%' : '—'}</Text>
														</HtmlTd>
													</HtmlTr>
												)}
											</Each>
										</HtmlTbody>
									</HtmlTable>
								</WideScroll>
							</If>
						}
					>
						<View class='flex items-center justify-center py-10 text-sm text-muted-foreground'>
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.models.editor.providers_empty')}</Text>
						</View>
					</If>
				}
			>
				<Text class='rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground'>
					{store.getTranslation('settings.models.editor.providers_user_unavailable')}
				</Text>
			</If>
		</View>
	);
}
