import {window} from '../../../lib/browser';
import {View, Text} from 'nsh';
import {useEmit, each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlLabel, HtmlDatalist, HtmlOption, HtmlButton} from '../../../ui/html';
import PricingSpecialRates from '../../pricing/SpecialRates';
import SettingsModelsPricingRateInput from './PricingRateInput';
import {ShadButton, ShadLabel, ShadInput, ShadSwitch} from '../../../ui';
import {Plus, Trash2, X} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {ModelPricing} from '../../../../frontend/types/generated/ModelPricing';
import type {PriceWeekday} from '../../../../frontend/types/generated/PriceWeekday';
import {computed} from '../../../lib/vue';
import {
	describeSheet,
	formatRate,
	tiersToDraft,
	serviceTiersToDraft,
	emptyRateDraft,
	WEEKDAYS,
	formatRange,
	RATE_FIELDS,
	describeTier,
} from '../../../../frontend/utils/pricing';
import type {PricingDraft} from '../../../../frontend/utils/pricing';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsModelsPricingEditor(
	props: {
		draft: PricingDraft;
		pricing: ModelPricing | null;
	} & ComponentProps
) {
	const emit = useEmit(props);

	const store = useMainStore();
	const translate = (key: string, args?: Record<string, string | number>) => store.getTranslation(key, args);

	const TIER_FIELDS = ['input', 'output', 'cache_read'] as const;
	const WINDOW_FIELDS = ['input', 'output'] as const;
	const WINDOW_KINDS = ['rates', 'factor'] as const;
	const FALLBACK_TIMEZONES = ['UTC', 'Europe/Berlin', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Shanghai', 'Asia/Tokyo'];

	const catalog = computed(() => props.pricing?.catalog?.price ?? null);
	const catalogServiceLines = computed(() => describeSheet({service_tiers: catalog.value?.service_tiers ?? {}}, translate));
	const summaryCards = computed(() => [
		{key: 'catalog', label: 'pricing.catalog_price', summary: props.pricing?.catalog?.summary ?? null, sheet: catalog.value},
		{key: 'billed', label: 'pricing.billed_price', summary: props.pricing?.effective?.summary ?? null, sheet: props.pricing?.effective?.price ?? null},
	]);
	const timezones = computed(() => {
		const supported = (Intl as unknown as {supportedValuesOf?: (key: string) => string[]}).supportedValuesOf?.('timeZone');
		return supported?.length ? ['UTC', ...supported] : FALLBACK_TIMEZONES;
	});

	function catalogPlaceholder(value: number | undefined): string {
		return value == null ? store.getTranslation('pricing.not_set') : store.getTranslation('pricing.catalog_value', {rate: formatRate(value)});
	}

	function toggleTiers(custom: boolean) {
		props.draft.tiers = custom ? tiersToDraft(catalog.value?.tiers ?? []) : null;
	}

	function toggleServiceTiers(custom: boolean) {
		props.draft.service_tiers = custom ? serviceTiersToDraft(catalog.value?.service_tiers ?? {}) : null;
	}

	function addTier() {
		const last = props.draft.tiers?.at(-1);
		const next = last ? Number(last.min_context_tokens) * 2 : 200001;
		props.draft.tiers?.push({min_context_tokens: String(next || 200001), rates: emptyRateDraft()});
	}

	function addServiceTier() {
		props.draft.service_tiers?.push({name: '', rates: emptyRateDraft(), tiers: []});
	}

	function addWindow() {
		props.draft.windows ??= [];
		props.draft.windows.push({days: [], start: '00:00', end: '08:00', timezone: 'UTC', from: '', until: '', factor: null, rates: emptyRateDraft()});
	}

	function removeWindow(index: number) {
		props.draft.windows?.splice(index, 1);
		if (props.draft.windows?.length === 0) props.draft.windows = null;
	}

	function toggleDay(days: PriceWeekday[], day: PriceWeekday) {
		const index = days.indexOf(day);
		if (index >= 0) days.splice(index, 1);
		else days.push(day);
		days.sort((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b));
	}

	return (
		<View class='shrink min-w-auto block rounded-lg border border-border bg-card p-4 space-y-5' testID='pricing-editor'>
			<View class='flex items-start justify-between gap-3'>
				<View class='shrink min-w-auto block'>
					<Text class='text-sm font-semibold text-foreground' role='header' accessibilityLevel={4}>
						{store.getTranslation('settings.models.editor.pricing')}
					</Text>
					<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('pricing.editor_desc')}
					</Text>
				</View>
				<If when={props.pricing?.override_pricing != null}>
					<ShadButton
						class='gap-1.5'
						variant='outline'
						size='sm'
						testID='pricing-remove-override'
						onClick={() => {
							emit('removeOverride');
						}}
					>
						<Trash2 class='h-4 w-4' />
						<Text class='shrink min-w-auto'>{store.getTranslation('pricing.remove_override')}</Text>
					</ShadButton>
				</If>
			</View>
			<View class='grid gap-3 md:grid-cols-2'>
				<Each of={each(summaryCards.value)} key={card => card.key}>
					{card => (
						<View class='shrink block rounded-md bg-muted/40 p-3 text-sm' testID={`pricing-summary-${card().key}`}>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation(card().label)}
							</Text>
							<If
								when={card().summary}
								else={
									<Text class='mt-1 text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('pricing.no_price')}
									</Text>
								}
							>
								<View class='mt-1 flex flex-wrap items-center gap-2'>
									<Text class='shrink min-w-auto font-medium tabular-nums'>
										{formatRange(card().summary.input)}
										{' / '}
										{formatRange(card().summary.output)}
									</Text>
									<PricingSpecialRates summary={card().summary} sheet={card().sheet} />
								</View>
							</If>
						</View>
					)}
				</Each>
			</View>
			<View class='block space-y-2' web={{element: 'section'}}>
				<Text class={cx('text-xs font-semibold uppercase tracking-wide text-muted-foreground')} role='header' accessibilityLevel={5}>
					{store.getTranslation('pricing.base_rates')}
				</Text>
				<View class='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
					<Each of={each(RATE_FIELDS)} key={field => field}>
						{field => (
							<View class='shrink block space-y-1.5'>
								<ShadLabel for={`pricing-rate-${field()}`}>
									<Text class='shrink min-w-auto'>{store.getTranslation(`pricing.rate.${field()}`)}</Text>
								</ShadLabel>
								<ShadInput
									id={`pricing-rate-${field()}`}
									modelValue={props.draft.rates[field()]}
									onUpdateModelValue={($value: any) => {
										props.draft.rates[field()] = $value;
									}}
									type='number'
									min='0'
									step='any'
									placeholder={catalogPlaceholder(catalog.value?.[field()])}
									testID={`pricing-${field()}`}
								/>
							</View>
						)}
					</Each>
				</View>
				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
					{store.getTranslation('pricing.base_rates_hint')}
				</Text>
			</View>
			<View class='block space-y-2' testID='pricing-tiers' web={{element: 'section'}}>
				<View class='flex items-center justify-between gap-3'>
					<View class='shrink min-w-auto block'>
						<Text class={cx('text-xs font-semibold uppercase tracking-wide text-muted-foreground')} role='header' accessibilityLevel={5}>
							{store.getTranslation('pricing.context_tiers')}
						</Text>
						<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
							{store.getTranslation('pricing.context_tiers_desc')}
						</Text>
					</View>
					<HtmlLabel class='min-w-auto flex shrink-0 items-center gap-2 text-xs'>
						<Text class='shrink min-w-auto'>{store.getTranslation('pricing.customize')}</Text>
						<ShadSwitch modelValue={props.draft.tiers !== null} testID='pricing-tiers-custom' onUpdateModelValue={toggleTiers} />
					</HtmlLabel>
				</View>
				<If
					when={props.draft.tiers === null}
					else={
						<>
							<Each of={each(props.draft.tiers)} key={(tier, index) => index}>
								{(tier, index) => (
									<View class='grid grid-cols-2 items-end gap-2 sm:grid-cols-[1.4fr_1fr_1fr_1fr_auto]'>
										<View class='shrink block col-span-2 space-y-1 sm:col-span-1'>
											<ShadLabel class='text-xs'>
												<Text class='shrink min-w-auto'>{store.getTranslation('pricing.threshold')}</Text>
											</ShadLabel>
											<ShadInput
												modelValue={tier().min_context_tokens}
												onUpdateModelValue={($value: any) => {
													tier().min_context_tokens = $value;
												}}
												type='number'
												min='1'
												step='1'
												testID={`pricing-tier-threshold-${index()}`}
											/>
										</View>
										<Each of={each(TIER_FIELDS)} key={field => field}>
											{field => (
												<SettingsModelsPricingRateInput
													modelValue={tier().rates[field()]}
													onUpdateModelValue={($value: any) => {
														tier().rates[field()] = $value;
													}}
													field={field()}
													testid={`pricing-tier-${field()}-${index()}`}
												/>
											)}
										</Each>
										<ShadButton
											class='h-9 w-9'
											variant='ghost'
											size='icon'
											accessibilityLabel={store.getTranslation('pricing.remove')}
											testID={`pricing-tier-remove-${index()}`}
											onClick={() => {
												props.draft.tiers.splice(index(), 1);
											}}
										>
											<X class='h-4 w-4' />
										</ShadButton>
									</View>
								)}
							</Each>
							<Text>
								<ShadButton class='gap-1.5' variant='outline' size='sm' testID='pricing-tier-add' onClick={addTier}>
									<Plus class='h-3.5 w-3.5' />
									<Text class='shrink min-w-auto'>{store.getTranslation('pricing.add_tier')}</Text>
								</ShadButton>
							</Text>
						</>
					}
				>
					<If
						when={catalog.value?.tiers?.length}
						else={
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('pricing.catalog_none')}
							</Text>
						}
					>
						<View class='block space-y-1 rounded-md bg-muted/40 p-3 text-xs text-muted-foreground' web={{element: 'ul'}}>
							<Each of={each(catalog.value.tiers)} key={tier => tier.min_context_tokens}>
								{tier => <Text web={{element: 'li'}}>{describeTier(tier(), translate)}</Text>}
							</Each>
						</View>
					</If>
				</If>
			</View>
			<View class='block space-y-2' testID='pricing-service-tiers' web={{element: 'section'}}>
				<View class='flex items-center justify-between gap-3'>
					<View class='shrink min-w-auto block'>
						<Text class={cx('text-xs font-semibold uppercase tracking-wide text-muted-foreground')} role='header' accessibilityLevel={5}>
							{store.getTranslation('pricing.service_tiers')}
						</Text>
						<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
							{store.getTranslation('pricing.service_tiers_desc')}
						</Text>
					</View>
					<HtmlLabel class='min-w-auto flex shrink-0 items-center gap-2 text-xs'>
						<Text class='shrink min-w-auto'>{store.getTranslation('pricing.customize')}</Text>
						<ShadSwitch modelValue={props.draft.service_tiers !== null} testID='pricing-service-custom' onUpdateModelValue={toggleServiceTiers} />
					</HtmlLabel>
				</View>
				<If
					when={props.draft.service_tiers === null}
					else={
						<>
							<Each of={each(props.draft.service_tiers)} key={(service, index) => index}>
								{(service, index) => (
									<View class='grid grid-cols-2 items-end gap-2 sm:grid-cols-[1.4fr_1fr_1fr_1fr_auto]'>
										<View class='shrink block col-span-2 space-y-1 sm:col-span-1'>
											<ShadLabel class='text-xs'>
												<Text class='shrink min-w-auto'>{store.getTranslation('pricing.service_tier_name')}</Text>
											</ShadLabel>
											<ShadInput
												modelValue={service().name}
												onUpdateModelValue={($value: any) => {
													service().name = $value;
												}}
												list='pricing-service-tier-names'
												placeholder='flex'
												testID={`pricing-service-name-${index()}`}
											/>
										</View>
										<Each of={each(TIER_FIELDS)} key={field => field}>
											{field => (
												<SettingsModelsPricingRateInput
													modelValue={service().rates[field()]}
													onUpdateModelValue={($value: any) => {
														service().rates[field()] = $value;
													}}
													field={field()}
													testid={`pricing-service-${field()}-${index()}`}
												/>
											)}
										</Each>
										<ShadButton
											class='h-9 w-9'
											variant='ghost'
											size='icon'
											accessibilityLabel={store.getTranslation('pricing.remove')}
											testID={`pricing-service-remove-${index()}`}
											onClick={() => {
												props.draft.service_tiers.splice(index(), 1);
											}}
										>
											<X class='h-4 w-4' />
										</ShadButton>
									</View>
								)}
							</Each>
							<HtmlDatalist id='pricing-service-tier-names'>
								<Each of={each(['flex', 'priority', 'batch', 'scale'])} key={name => name}>
									{name => <HtmlOption value={name()} />}
								</Each>
							</HtmlDatalist>
							<Text>
								<ShadButton class='gap-1.5' variant='outline' size='sm' testID='pricing-service-add' onClick={addServiceTier}>
									<Plus class='h-3.5 w-3.5' />
									<Text class='shrink min-w-auto'>{store.getTranslation('pricing.add_service_tier')}</Text>
								</ShadButton>
							</Text>
						</>
					}
				>
					<If
						when={catalogServiceLines.value.length}
						else={
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('pricing.catalog_none')}
							</Text>
						}
					>
						<View class='block space-y-1 rounded-md bg-muted/40 p-3 text-xs text-muted-foreground' web={{element: 'ul'}}>
							<Each of={each(catalogServiceLines.value)} key={(line, index) => index}>
								{(line, index) => (
									<Text class={cx('whitespace-pre')} web={{element: 'li'}}>
										{line()}
									</Text>
								)}
							</Each>
						</View>
					</If>
				</If>
			</View>
			<View class='block space-y-2' testID='pricing-windows' web={{element: 'section'}}>
				<View class='block'>
					<Text class={cx('text-xs font-semibold uppercase tracking-wide text-muted-foreground')} role='header' accessibilityLevel={5}>
						{store.getTranslation('pricing.windows')}
					</Text>
					<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('pricing.windows_desc')}
					</Text>
				</View>
				<Each of={each(props.draft.windows ?? [])} key={(window, index) => index}>
					{(window, index) => (
						<View class='block space-y-2 rounded-md border border-border p-3'>
							<View class='flex flex-wrap items-center gap-1' role='group' accessibilityLabel={store.getTranslation('pricing.days')}>
								<Each of={each(WEEKDAYS)} key={day => day}>
									{day => (
										<HtmlButton
											class={cx(
												'border-border shrink min-w-auto rounded-md border px-2 py-1 text-xs transition-colors',
												window().days.includes(day())
													? 'border-primary bg-primary text-primary-foreground'
													: 'border-border text-muted-foreground hover:bg-muted'
											)}
											type='button'
											testID={`pricing-window-day-${day()}-${index()}`}
											onClick={() => {
												toggleDay(window().days, day());
											}}
											accessibilityState={{pressed: window().days.includes(day())}}
										>
											<Text>{store.getTranslation(`pricing.day_short.${day()}`)}</Text>
										</HtmlButton>
									)}
								</Each>
								<Text class='shrink min-w-auto ml-1 text-xs text-muted-foreground'>
									{window().days.length === 0 ? store.getTranslation('pricing.days_every') : ''}
								</Text>
								<View class='shrink min-w-auto ml-auto flex gap-1' role='group' accessibilityLabel={store.getTranslation('pricing.window_kind')}>
									<Each of={each(WINDOW_KINDS)} key={kind => kind}>
										{kind => (
											<HtmlButton
												class={cx(
													'border-border shrink min-w-auto rounded-md border px-2 py-1 text-xs transition-colors',
													(window().factor !== null) === (kind() === 'factor')
														? 'border-primary bg-primary text-primary-foreground'
														: 'border-border text-muted-foreground hover:bg-muted'
												)}
												type='button'
												testID={`pricing-window-kind-${kind()}-${index()}`}
												onClick={() => {
													window().factor = kind() === 'factor' ? (window().factor ?? '0.5') : null;
												}}
												accessibilityState={{pressed: (window().factor !== null) === (kind() === 'factor')}}
											>
												<Text>{store.getTranslation(`pricing.window_kind_${kind()}`)}</Text>
											</HtmlButton>
										)}
									</Each>
								</View>
							</View>
							<View class='grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_1.4fr_1fr_1fr_auto]'>
								<View class='shrink block space-y-1'>
									<ShadLabel class='text-xs'>
										<Text class='shrink min-w-auto'>{store.getTranslation('pricing.start')}</Text>
									</ShadLabel>
									<ShadInput
										modelValue={window().start}
										onUpdateModelValue={($value: any) => {
											window().start = $value;
										}}
										type='time'
										testID={`pricing-window-start-${index()}`}
									/>
								</View>
								<View class='shrink block space-y-1'>
									<ShadLabel class='text-xs'>
										<Text class='shrink min-w-auto'>{store.getTranslation('pricing.end')}</Text>
									</ShadLabel>
									<ShadInput
										modelValue={window().end}
										onUpdateModelValue={($value: any) => {
											window().end = $value;
										}}
										type='time'
										testID={`pricing-window-end-${index()}`}
									/>
								</View>
								<View class='shrink block col-span-2 space-y-1 sm:col-span-1'>
									<ShadLabel class='text-xs'>
										<Text class='shrink min-w-auto'>{store.getTranslation('pricing.timezone')}</Text>
									</ShadLabel>
									<ShadInput
										modelValue={window().timezone}
										onUpdateModelValue={($value: any) => {
											window().timezone = $value;
										}}
										list='pricing-timezones'
										testID={`pricing-window-timezone-${index()}`}
									/>
								</View>
								<If
									when={window().factor === null}
									else={
										<View class='shrink block space-y-1 sm:col-span-2'>
											<ShadLabel class='text-xs' for={`pricing-window-factor-${index()}`}>
												<Text class='shrink min-w-auto'>{store.getTranslation('pricing.window_factor')}</Text>
											</ShadLabel>
											<ShadInput
												id={`pricing-window-factor-${index()}`}
												modelValue={window().factor}
												onUpdateModelValue={($value: any) => {
													window().factor = $value;
												}}
												type='number'
												min='0'
												step='any'
												testID={`pricing-window-factor-${index()}`}
											/>
										</View>
									}
								>
									<Each of={each(WINDOW_FIELDS)} key={field => field}>
										{field => (
											<SettingsModelsPricingRateInput
												modelValue={window().rates[field()]}
												onUpdateModelValue={($value: any) => {
													window().rates[field()] = $value;
												}}
												field={field()}
												testid={`pricing-window-${field()}-${index()}`}
											/>
										)}
									</Each>
								</If>
								<ShadButton
									class='h-9 w-9'
									variant='ghost'
									size='icon'
									accessibilityLabel={store.getTranslation('pricing.remove')}
									testID={`pricing-window-remove-${index()}`}
									onClick={() => {
										removeWindow(index());
									}}
								>
									<X class='h-4 w-4' />
								</ShadButton>
							</View>
							<View class='grid grid-cols-2 gap-2 sm:max-w-md'>
								<View class='shrink block space-y-1'>
									<ShadLabel class='text-xs'>
										<Text class='shrink min-w-auto'>{store.getTranslation('pricing.valid_from')}</Text>
									</ShadLabel>
									<ShadInput
										modelValue={window().from}
										onUpdateModelValue={($value: any) => {
											window().from = $value;
										}}
										type='datetime-local'
										testID={`pricing-window-from-${index()}`}
									/>
								</View>
								<View class='shrink block space-y-1'>
									<ShadLabel class='text-xs'>
										<Text class='shrink min-w-auto'>{store.getTranslation('pricing.valid_until')}</Text>
									</ShadLabel>
									<ShadInput
										modelValue={window().until}
										onUpdateModelValue={($value: any) => {
											window().until = $value;
										}}
										type='datetime-local'
										testID={`pricing-window-until-${index()}`}
									/>
								</View>
							</View>
						</View>
					)}
				</Each>
				<HtmlDatalist id='pricing-timezones'>
					<Each of={each(timezones.value)} key={zone => zone}>
						{zone => <HtmlOption value={zone()} />}
					</Each>
				</HtmlDatalist>
				<Text>
					<ShadButton class='gap-1.5' variant='outline' size='sm' testID='pricing-window-add' onClick={addWindow}>
						<Plus class='h-3.5 w-3.5' />
						<Text class='shrink min-w-auto'>{store.getTranslation('pricing.add_window')}</Text>
					</ShadButton>
				</Text>
			</View>
			<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
				{store.getTranslation('settings.models.editor.pricing_unit')}
			</Text>
		</View>
	);
}
