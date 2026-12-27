import {View, Text, Scroll} from 'nsh';
import {onKeys, each, Dynamic} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlButton, HtmlA} from '../../../ui/html';
import {ShadPopover, ShadPopoverTrigger, ShadButton, ShadPopoverContent, ShadInput, ShadBadge} from '../../../ui';
import {ChevronsUpDown, ExternalLink, Info, TriangleAlert} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {CATALOG_VENDORS, VENDOR_PROFILES} from '../../../../frontend/types/generated/vendors';
import type {ProviderSetup} from '../../../composables/useProviderSetup';
import {ref, computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsProvidersVendorPicker(props: {setup: ProviderSetup} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`settings.providers.${key}`);

	const open = ref(false);
	const query = ref('');
	const ALL = [...new Set([...Object.keys(VENDOR_PROFILES), ...Object.keys(CATALOG_VENDORS)])].sort(
		(a, b) => Number(b in VENDOR_PROFILES) - Number(a in VENDOR_PROFILES) || a.localeCompare(b)
	);
	const ROW =
		'flex w-full items-center justify-between gap-3 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none data-[selected=true]:bg-accent';
	const VALID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

	const chosen = computed(() => props.setup.form.vendor.trim());
	const host = computed(() => props.setup.host);
	const auto = computed(() => props.setup.autoVendor);
	const autoSource = computed(() => (props.setup.hostVendor ? 'host' : auto.value ? 'kind' : null));
	const effective = computed(() => props.setup.vendor);
	const known = computed(() => !effective.value || effective.value in CATALOG_VENDORS || effective.value in VENDOR_PROFILES);

	const status = computed(() => {
		const vendor = effective.value;
		if (!vendor) return t('vendor_status_none');
		const count = CATALOG_VENDORS[vendor] ?? 0;
		const profile = vendor in VENDOR_PROFILES;
		if (!count && !profile) return store.getTranslation('settings.providers.vendor_status_unknown', {vendor});
		const prices = count ? store.getTranslation('settings.providers.vendor_status_prices', {vendor, count}) : t('vendor_status_no_prices');
		return profile ? `${prices} ${t('vendor_status_profile')}` : prices;
	});

	const shown = computed(() => {
		const q = query.value.trim().toLowerCase();
		return q ? ALL.filter(slug => slug.includes(q)) : ALL;
	});
	const custom = computed(() => {
		const q = query.value.trim().toLowerCase();
		return q && VALID.test(q) && !ALL.includes(q) ? q : '';
	});

	function pick(slug: string) {
		props.setup.form.vendor = slug;
		open.value = false;
		query.value = '';
	}

	function pickTyped() {
		const exact = query.value.trim().toLowerCase();
		if (ALL.includes(exact)) pick(exact);
		else if (shown.value.length === 1) pick(shown.value[0]!);
		else if (custom.value) pick(custom.value);
	}

	return (
		<View class='shrink min-w-auto block space-y-3'>
			<ShadPopover
				open={open.value}
				onUpdateOpen={($value: any) => {
					open.value = $value;
				}}
			>
				<ShadPopoverTrigger asChild>
					<ShadButton
						class='w-full justify-between font-normal'
						id='provider-vendor'
						variant='outline'
						role='combobox'
						accessibilityLabel={t('vendor')}
						testID='provider-vendor'
						accessibilityState={{expanded: open.value}}
					>
						<If
							when={chosen.value}
							else={
								<Text class='shrink truncate'>
									{t('vendor_auto')}
									<If when={auto.value}>
										<Text class='font-mono text-muted-foreground'>
											{' · '}
											{auto.value}
										</Text>
									</If>
								</Text>
							}
						>
							<Text class='shrink min-w-auto font-mono'>{chosen.value}</Text>
						</If>
						<ChevronsUpDown class='size-4 shrink-0 opacity-50' />
					</ShadButton>
				</ShadPopoverTrigger>
				<ShadPopoverContent class='w-(--reka-popover-trigger-width) p-0' align='start'>
					<View class='border-border block border-b p-2'>
						<ShadInput
							class='h-8'
							modelValue={query.value}
							onUpdateModelValue={($value: any) => {
								query.value = $value;
							}}
							placeholder={t('vendor_search')}
							testID='provider-vendor-search'
							onKeydown={onKeys('enter.prevent', pickTyped)}
						/>
					</View>
					<Scroll keyboardShouldPersistTaps='handled' class='max-h-72' contentClass='block p-1' role='listbox'>
						<Text>
							<If when={!query.value}>
								<HtmlButton
									class={cx(ROW)}
									type='button'
									data-selected={!chosen.value}
									testID='provider-vendor-auto'
									onClick={() => {
										pick('');
									}}
								>
									<Text>
										<Text>{t('vendor_auto')}</Text>
										<Text class='text-xs text-muted-foreground'>{auto.value ?? t('vendor_none')}</Text>
									</Text>
								</HtmlButton>
							</If>
							<Each of={each(shown.value)} key={slug => slug}>
								{slug => (
									<HtmlButton
										class={cx(ROW)}
										type='button'
										data-selected={slug() === chosen.value}
										testID={`provider-vendor-option-${slug()}`}
										onClick={() => {
											pick(slug());
										}}
									>
										<Text class='font-mono'>{slug()}</Text>
										<View class='flex items-center gap-2 text-xs text-muted-foreground'>
											<If when={slug() in VENDOR_PROFILES}>
												<ShadBadge variant='secondary'>
													<Text class='shrink min-w-auto'>{t('vendor_profile_badge')}</Text>
												</ShadBadge>
											</If>
											<If when={CATALOG_VENDORS[slug()]}>
												<Text class='shrink min-w-auto'>
													{store.getTranslation('settings.providers.vendor_models', {count: CATALOG_VENDORS[slug()]})}
												</Text>
											</If>
										</View>
									</HtmlButton>
								)}
							</Each>
							<If when={custom.value}>
								<HtmlButton
									class={cx(ROW)}
									type='button'
									testID='provider-vendor-custom'
									onClick={() => {
										pick(custom.value);
									}}
								>
									<Text>
										<Text>
											{t('vendor_use')} <Text class='font-mono'>{custom.value}</Text>
										</Text>
										<Text class='text-xs text-muted-foreground'>{t('vendor_unknown_short')}</Text>
									</Text>
								</HtmlButton>
							</If>
						</Text>
						<If when={!shown.value.length && !custom.value}>
							<Text class='px-2 py-6 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
								{t('vendor_invalid')}
							</Text>
						</If>
					</Scroll>
				</ShadPopoverContent>
			</ShadPopover>
			<View
				class={cx('border-border flex gap-2 rounded-md border p-3 text-sm', known.value ? 'bg-muted/40' : 'border-destructive/40 bg-destructive/5')}
				testID='provider-vendor-status'
			>
				<Dynamic class={cx('mt-0.5 size-4 shrink-0', known.value ? 'text-muted-foreground' : 'text-destructive')} is={known.value ? Info : TriangleAlert} />
				<View class='shrink min-w-auto block space-y-1'>
					<If when={!chosen.value && autoSource.value}>
						<Text web={{element: 'p'}}>
							{store.getTranslation(`settings.providers.vendor_auto_${autoSource.value}`, {vendor: auto.value, host: host.value})}
						</Text>
					</If>
					<Text web={{element: 'p'}}>{status.value}</Text>
				</View>
			</View>
			<View class='flex flex-wrap gap-x-4 gap-y-1 text-xs'>
				<HtmlA class='shrink min-w-auto inline-flex items-center gap-1 text-primary hover:underline' href='https://models.dev' target='_blank' rel='noopener'>
					<Text class='shrink min-w-auto'>{t('vendor_link_catalog')}</Text>
					<ExternalLink class='size-3' />
				</HtmlA>
				<HtmlA
					class='shrink min-w-auto inline-flex items-center gap-1 text-primary hover:underline'
					href='https://github.com/Henrik-3/omniference/blob/main/docs/vendor-profiles.md'
					target='_blank'
					rel='noopener'
				>
					<Text class='shrink min-w-auto'>{t('vendor_link_profiles')}</Text>
					<ExternalLink class='size-3' />
				</HtmlA>
			</View>
		</View>
	);
}
