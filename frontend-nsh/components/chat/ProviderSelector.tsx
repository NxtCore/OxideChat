import {View, Text, Scroll} from 'nsh';
import {each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton, Markup, HtmlImg, HtmlInput} from '../../ui/html';
import {Bookmark, Server, ChevronDown, Check, Loader2, Sparkles, Search, Filter, Bot, Tag, Cpu, Clock, Gauge, Activity} from '../../lib/icons';
import {useModelStore} from '../../stores/modelStore';
import {usePreferencesStore} from '../../stores/preferencesStore';
import {useMainStore} from '../../stores';
import {useIconsStore} from '../../stores/icons';
import {sanitizeSvg} from '../../utils/sanitizeSvg';
import {cn} from '../../lib/utils';
import {PopupRoom, ShadPopover as Popover, ShadPopoverContent as PopoverContent, ShadPopoverTrigger as PopoverTrigger} from '../../ui';
import {ShadTooltip as Tooltip, ShadTooltipContent as TooltipContent, ShadTooltipTrigger as TooltipTrigger} from '../../ui';
import type {ProviderOption} from '../../../frontend/types/chat';
import {ref, computed, watch} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatProviderSelector(props: {class?: string} & ComponentProps) {
	const modelStore = useModelStore();
	const preferencesStore = usePreferencesStore();
	const store = useMainStore();
	const iconStore = useIconsStore();

	const isOpen = ref(false);
	const loading = computed(() => modelStore.providerOptionsLoading);
	const options = computed(() => modelStore.providerOptions);
	const parentUnavailable = computed(() => modelStore.providerOptionsUnavailable);

	const searchQuery = ref('');
	const sortBy = ref<'recommend' | 'latency' | 'throughput' | 'price' | 'uptime'>('recommend');
	const showSortMenu = ref(false);

	const sortOptions = [
		{value: 'recommend', labelKey: 'chat.provider_selector.sort_recommended'},
		{value: 'latency', labelKey: 'chat.provider_selector.sort_latency'},
		{value: 'throughput', labelKey: 'chat.provider_selector.sort_throughput'},
		{value: 'price', labelKey: 'chat.provider_selector.sort_price'},
		{value: 'uptime', labelKey: 'chat.provider_selector.sort_uptime'},
	] as const;

	const hoveredOpt = ref<ProviderOption | null>(null);
	const isHoveringAuto = ref(false);

	function recommendScore(opt: ProviderOption): number {
		const operational = opt.status == null || opt.status >= 0 ? 1 : 0;
		const uptime = (opt.uptime ?? 50) / 100;
		const latencyScore = opt.latency != null ? Math.max(0, 1 - opt.latency / 5000) : 0.5;
		const throughputScore = opt.throughput != null ? Math.min(opt.throughput / 300, 1) : 0.5;
		return operational * (uptime * 0.4 + latencyScore * 0.35 + throughputScore * 0.25);
	}

	const filteredOptions = computed(() => {
		if (!searchQuery.value.trim()) return options.value;
		const q = searchQuery.value.toLowerCase();
		return options.value.filter(o => (o.provider_name ?? '').toLowerCase().includes(q) || (o.provider_slug ?? '').toLowerCase().includes(q));
	});

	const sortedOptions = computed(() => {
		const list = [...filteredOptions.value];
		list.sort((a, b) => {
			switch (sortBy.value) {
				case 'latency':
					return (a.latency ?? Infinity) - (b.latency ?? Infinity);
				case 'throughput':
					return (b.throughput ?? 0) - (a.throughput ?? 0);
				case 'price':
					return (a.price_input ?? Infinity) + (a.price_output ?? Infinity) - ((b.price_input ?? Infinity) + (b.price_output ?? Infinity));
				case 'uptime':
					return (b.uptime ?? 0) - (a.uptime ?? 0);
				default:
					return recommendScore(b) - recommendScore(a);
			}
		});
		return list;
	});

	const detailOpt = computed<ProviderOption | null>(() => {
		if (hoveredOpt.value) return hoveredOpt.value;
		if (isHoveringAuto.value) return null;
		if (modelStore.selectedProviderSlug) {
			return options.value.find(o => (o.provider_slug || '') === modelStore.selectedProviderSlug) ?? null;
		}
		return null;
	});

	const autoDetails = computed(() => sortedOptions.value[0] ?? null);

	const isVisible = computed(() => modelStore.providerSelectorVisible);

	const selectedLabel = computed(() => modelStore.selectedProviderName ?? store.getTranslation('chat.provider_selector.automatic'));

	const triggerIcon = computed(() => {
		if (!modelStore.selectedProviderSlug) return null;
		const match = options.value.find(o => (o.provider_slug || '') === modelStore.selectedProviderSlug);
		const icon = iconStore.getProviderIcon(match?.provider_name ?? modelStore.selectedProviderSlug, undefined);
		if (icon?.type === 'svg') return {...icon, icon: sanitizeSvg(icon.icon)};
		return icon;
	});

	function rowDisabled(opt: ProviderOption): boolean {
		return opt.status != null && opt.status < 0;
	}

	function isSelected(opt: ProviderOption): boolean {
		return !!modelStore.selectedProviderSlug && (opt.provider_slug || '') === modelStore.selectedProviderSlug;
	}

	function isProviderHealthy(opt: ProviderOption): boolean {
		if (opt.status != null && opt.status < 0) return false;
		if (opt.uptime != null && opt.uptime < 95) return false;
		return true;
	}

	function getStatusColor(opt: ProviderOption): string {
		if (opt.status == null) return 'bg-success';
		if (opt.status < 0) return 'bg-destructive';
		if (opt.uptime != null && opt.uptime < 95) return 'bg-warning';
		return 'bg-success';
	}

	function getProviderIconData(name: string | null, slug: string | null) {
		return iconStore.getProviderIcon(name ?? slug ?? '', undefined);
	}

	function providerIconHtml(name: string | null, slug: string | null): string {
		const icon = getProviderIconData(name, slug);
		return icon?.type === 'svg' ? sanitizeSvg(icon.icon) : '';
	}

	function formatPrice(value: number | null): string {
		if (value == null) return '—';
		return `$${value.toFixed(2)}`;
	}

	function formatLatency(value: number | null): string {
		if (value == null) return '—';
		return `${Math.round(value)}ms`;
	}

	function formatThroughput(value: number | null): string {
		if (value == null) return '—';
		return `${Math.round(value)} t/s`;
	}

	function formatUptime(value: number | null): string {
		if (value == null) return '—';
		return `${value.toFixed(1)}%`;
	}

	function formatContextFull(value: number | null): string {
		if (value == null) return '—';
		if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(0)}M`;
		if (value >= 1_000) return `${(value / 1_000).toFixed(0)}K`;
		return String(value);
	}

	const selectedModelIsDefault = computed(() => !!modelStore.selectedModel && modelStore.selectedModel.model_id === store.preferences?.default_model_key);

	function isDefaultProvider(slug: string | null): boolean {
		const pref = store.preferences?.default_provider_slug ?? null;
		return pref === slug;
	}

	async function setDefaultProvider(slug: string | null) {
		if (!selectedModelIsDefault.value) return;
		await preferencesStore.updatePreferences({default_provider_slug: slug});
	}

	function selectAuto() {
		modelStore.setProviderSelection(null);
		isOpen.value = false;
	}

	function selectOption(opt: ProviderOption) {
		if (!opt.provider_slug) return;
		modelStore.setProviderSelection(opt.provider_slug, modelStore.providerRoutingMode);
		isOpen.value = false;
	}

	watch(isOpen, open => {
		if (open) {
			modelStore.loadProviderOptions();
		} else {
			hoveredOpt.value = null;
			isHoveringAuto.value = false;
		}
	});

	return (
		<If when={isVisible.value}>
			<Popover
				open={isOpen.value}
				onUpdateOpen={($value: any) => {
					isOpen.value = $value;
				}}
			>
				<PopoverTrigger asChild>
					<HtmlButton
						class={cx(
							cn(
								'flex items-center gap-2 px-2 py-1 rounded-md hover:bg-accent transition-colors text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
								modelStore.selectedProviderSlug ? 'text-primary' : 'text-muted-foreground',
								props.class
							)
						)}
						type='button'
					>
						<If when={modelStore.selectedProviderSlug} else={<Server class='h-4 w-4' accessibilityElementsHidden />}>
							<If
								when={triggerIcon.value?.type === 'svg'}
								else={
									<If when={triggerIcon.value?.type === 'png'} else={<Server class='h-4 w-4' accessibilityElementsHidden />}>
										<HtmlImg class='shrink h-4 w-4' src={triggerIcon.value.icon} alt='' />
									</If>
								}
							>
								<Markup class='shrink h-4 w-4 flex items-center justify-center [&>svg]:h-full [&>svg]:w-full' html={triggerIcon.value.icon} />
							</If>
						</If>
						<Text class='shrink max-w-32 truncate font-medium'>{selectedLabel.value}</Text>
						<ChevronDown class='h-3 w-3 text-muted-foreground' accessibilityElementsHidden />
					</HtmlButton>
				</PopoverTrigger>
				<PopoverContent
					class='w-[560px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl p-0'
					testID='provider-picker'
					align='end'
					sideOffset={8}
					collisionPadding={8}
				>
					<PopupRoom>
						{(room: () => number | undefined) => (
							<View class='flex h-[460px] flex-col sm:h-[380px] sm:flex-row' style={{maxHeight: room()}}>
								<View class='border-border flex min-h-0 flex-1 flex-col border-b sm:w-60 sm:flex-none sm:border-r sm:border-b-0'>
									<View class='border-border block group relative h-12 shrink-0 border-b p-2'>
										<Search
											class='pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-muted-foreground group-focus-within:text-primary'
											accessibilityElementsHidden
										/>
										<HtmlInput
											class='h-8 w-full rounded-md bg-muted/60 pr-9 pl-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:inset-ring focus-visible:inset-ring-primary/50'
											modelValue={searchQuery.value}
											onUpdateModelValue={($value: any) => {
												searchQuery.value = $value;
											}}
											type='text'
											autofocus
											accessibilityLabel={store.getTranslation('chat.provider_selector.search_placeholder')}
											placeholder={store.getTranslation('chat.provider_selector.search_placeholder')}
										/>
										<View class='absolute right-3 top-1/2 flex -translate-y-1/2'>
											<View class='shrink min-w-auto block relative'>
												<Text>
													<HtmlButton
														class={cx(
															'inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded-md text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
															sortBy.value !== 'recommend' ? 'text-primary' : ''
														)}
														type='button'
														accessibilityLabel={store.getTranslation('chat.provider_selector.sort_label')}
														onClick={() => {
															showSortMenu.value = !showSortMenu.value;
														}}
														accessibilityState={{expanded: showSortMenu.value}}
													>
														<Filter class='h-3.5 w-3.5' accessibilityElementsHidden />
													</HtmlButton>
												</Text>
												<If when={showSortMenu.value}>
													<View class={cx('block absolute right-0 top-7 z-50 w-40 rounded-md border border-border bg-popover shadow-md py-1')}>
														<Each of={each(sortOptions)} key={opt => opt.value}>
															{opt => (
																<HtmlButton
																	class='w-full px-3 py-1.5 text-xs text-left hover:bg-accent transition-colors flex items-center justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
																	type='button'
																	onClick={() => {
																		sortBy.value = opt().value;
																		showSortMenu.value = false;
																	}}
																>
																	<Text class='shrink min-w-auto'>{store.getTranslation(opt().labelKey)}</Text>
																	<If when={sortBy.value === opt().value}>
																		<Check class='h-3 w-3 text-primary' accessibilityElementsHidden />
																	</If>
																</HtmlButton>
															)}
														</Each>
													</View>
												</If>
											</View>
										</View>
									</View>
									<Scroll
										keyboardShouldPersistTaps='handled'
										class='min-h-0 flex-1 overscroll-contain [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]'
										contentClass='block'
									>
										<If
											when={loading.value}
											else={
												<>
													<View
														class={cx(
															'flex w-full items-center gap-1 pr-2 transition-colors',
															!modelStore.selectedProviderSlug && hoveredOpt.value === null ? 'bg-accent/70' : 'hover:bg-accent/40'
														)}
													>
														<HtmlButton
															class='flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left focus-visible:outline-none focus-visible:inset-ring-2 focus-visible:inset-ring-ring'
															type='button'
															onMouseenter={() => {
																hoveredOpt.value = null;
																isHoveringAuto.value = true;
															}}
															onMouseleave={() => {
																isHoveringAuto.value = false;
															}}
															onFocus={() => {
																hoveredOpt.value = null;
																isHoveringAuto.value = true;
															}}
															onBlur={() => {
																isHoveringAuto.value = false;
															}}
															onClick={selectAuto}
														>
															<View class='h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0'>
																<Sparkles class='h-4 w-4 text-muted-foreground' accessibilityElementsHidden />
															</View>
															<View class='block flex-1 min-w-0'>
																<Text class='text-sm font-medium'>{store.getTranslation('chat.provider_selector.automatic')}</Text>
																<Text class='text-xs text-muted-foreground'>
																	{store.getTranslation('chat.provider_selector.automatic_hint')}
																</Text>
															</View>
															<If when={!modelStore.selectedProviderSlug}>
																<Check class='h-4 w-4 text-primary shrink-0' accessibilityElementsHidden />
															</If>
														</HtmlButton>
														<If when={selectedModelIsDefault.value}>
															<Tooltip>
																<TooltipTrigger asChild>
																	<HtmlButton
																		class='inline-flex size-6 min-h-6 min-w-6 shrink-0 items-center justify-center rounded hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
																		type='button'
																		accessibilityLabel={store.getTranslation('chat.provider_selector.set_as_default')}
																		onClick={() => {
																			setDefaultProvider(null);
																		}}
																		accessibilityState={{pressed: isDefaultProvider(null)}}
																	>
																		<Bookmark
																			class={cx(
																				'h-4 w-4',
																				isDefaultProvider(null) ? 'fill-primary stroke-primary' : 'text-muted-foreground'
																			)}
																			accessibilityElementsHidden
																		/>
																	</HtmlButton>
																</TooltipTrigger>
																<TooltipContent>
																	<Text web={{element: 'p'}}>{store.getTranslation('chat.provider_selector.set_as_default')}</Text>
																</TooltipContent>
															</Tooltip>
														</If>
													</View>
													<If
														when={parentUnavailable.value}
														else={
															<If
																when={sortedOptions.value.length > 0}
																else={
																	<Text class='p-4 text-center text-xs text-muted-foreground'>
																		{store.getTranslation('chat.provider_selector.no_providers')}
																	</Text>
																}
															>
																<Each of={each(sortedOptions.value)} key={opt => opt.id}>
																	{opt => (
																		<View
																			class={cx('flex w-full items-center gap-1 pr-2 transition-colors', [
																				rowDisabled(opt()) ? 'opacity-40 pointer-events-none' : '',
																				hoveredOpt.value?.id === opt().id ||
																				(isSelected(opt()) && hoveredOpt.value === null && !isHoveringAuto.value)
																					? 'bg-accent/70'
																					: 'hover:bg-accent/40',
																			])}
																		>
																			<HtmlButton
																				class='flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left focus-visible:outline-none focus-visible:inset-ring-2 focus-visible:inset-ring-ring'
																				type='button'
																				disabled={rowDisabled(opt())}
																				onMouseenter={() => {
																					hoveredOpt.value = opt();
																					isHoveringAuto.value = false;
																				}}
																				onMouseleave={() => {
																					hoveredOpt.value = null;
																				}}
																				onFocus={() => {
																					hoveredOpt.value = opt();
																					isHoveringAuto.value = false;
																				}}
																				onBlur={() => {
																					hoveredOpt.value = null;
																				}}
																				onClick={() => {
																					selectOption(opt());
																				}}
																			>
																				<View class='h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0 overflow-hidden'>
																					<If
																						when={
																							getProviderIconData(opt().provider_name, opt().provider_slug)?.type === 'svg'
																						}
																						else={
																							<If
																								when={
																									getProviderIconData(opt().provider_name, opt().provider_slug)
																										?.type === 'png'
																								}
																								else={
																									<Bot
																										class='h-3.5 w-3.5 text-muted-foreground'
																										accessibilityElementsHidden
																									/>
																								}
																							>
																								<HtmlImg
																									class='shrink h-4 w-4'
																									src={
																										getProviderIconData(opt().provider_name, opt().provider_slug)
																											?.icon
																									}
																									alt=''
																								/>
																							</If>
																						}
																					>
																						<Markup
																							class='shrink h-4 w-4 flex items-center justify-center [&>svg]:h-full [&>svg]:w-full'
																							html={providerIconHtml(opt().provider_name, opt().provider_slug)}
																						/>
																					</If>
																				</View>
																				<View class='block flex-1 min-w-0'>
																					<Text class='text-sm font-medium truncate'>
																						{opt().provider_name || opt().provider_slug || '—'}
																					</Text>
																					<Text class='text-xs text-muted-foreground truncate'>{opt().provider_slug}</Text>
																				</View>
																				<View
																					class={cx('block h-2 w-2 rounded-full shrink-0', getStatusColor(opt()))}
																					accessibilityElementsHidden
																				/>
																			</HtmlButton>
																			<If when={selectedModelIsDefault.value}>
																				<Tooltip>
																					<TooltipTrigger asChild>
																						<HtmlButton
																							class='inline-flex size-6 min-h-6 min-w-6 shrink-0 items-center justify-center rounded hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
																							type='button'
																							accessibilityLabel={store.getTranslation(
																								'chat.provider_selector.set_as_default'
																							)}
																							onClick={() => {
																								setDefaultProvider(opt().provider_slug);
																							}}
																							accessibilityState={{pressed: isDefaultProvider(opt().provider_slug)}}
																						>
																							<Bookmark
																								class={cx(
																									'h-4 w-4',
																									isDefaultProvider(opt().provider_slug)
																										? 'fill-primary stroke-primary'
																										: 'text-muted-foreground'
																								)}
																								accessibilityElementsHidden
																							/>
																						</HtmlButton>
																					</TooltipTrigger>
																					<TooltipContent>
																						<Text web={{element: 'p'}}>
																							{store.getTranslation('chat.provider_selector.set_as_default')}
																						</Text>
																					</TooltipContent>
																				</Tooltip>
																			</If>
																		</View>
																	)}
																</Each>
															</If>
														}
													>
														<Text class='p-4 text-center text-xs text-muted-foreground'>
															{store.getTranslation('chat.provider_selector.unavailable_for_key')}
														</Text>
													</If>
												</>
											}
										>
											<View class='flex items-center justify-center py-8 text-muted-foreground'>
												<Loader2 class='h-5 w-5 animate-spin' accessibilityElementsHidden />
											</View>
										</If>
									</Scroll>
								</View>
								<Scroll
									keyboardShouldPersistTaps='handled'
									class='shrink min-h-0 min-w-0 overscroll-contain max-sm:max-h-[42%] sm:flex-1'
									contentClass='flex flex-col'
								>
									<If
										when={detailOpt.value === null}
										else={
											<>
												<View class='border-border flex h-10 shrink-0 items-center gap-2 border-b px-4 sm:h-12'>
													<View class='h-4 w-4 flex items-center justify-center shrink-0 overflow-hidden'>
														<If
															when={getProviderIconData(detailOpt.value.provider_name, detailOpt.value.provider_slug)?.type === 'svg'}
															else={
																<If
																	when={
																		getProviderIconData(detailOpt.value.provider_name, detailOpt.value.provider_slug)?.type === 'png'
																	}
																	else={<Bot class='h-4 w-4 text-muted-foreground' />}
																>
																	<HtmlImg
																		class='shrink h-4 w-4'
																		src={getProviderIconData(detailOpt.value.provider_name, detailOpt.value.provider_slug)?.icon}
																		alt=''
																	/>
																</If>
															}
														>
															<Markup
																class='shrink h-4 w-4 flex items-center justify-center [&>svg]:h-full [&>svg]:w-full'
																html={providerIconHtml(detailOpt.value.provider_name, detailOpt.value.provider_slug)}
															/>
														</If>
													</View>
													<Text class='shrink font-semibold text-sm truncate'>
														{detailOpt.value.provider_name || detailOpt.value.provider_slug}
													</Text>
												</View>
												<View class='shrink block space-y-1.5 px-4 py-2 text-xs sm:space-y-2.5 sm:py-3'>
													<View class='flex items-center justify-between gap-2'>
														<View class='shrink min-w-auto flex items-center gap-1.5 text-muted-foreground'>
															<Tag class='h-3 w-3' />
															<Text class='shrink min-w-auto text-xs'>{store.getTranslation('chat.provider_selector.col_price')}</Text>
														</View>
														<Text class='shrink min-w-auto text-right'>
															<Text class='text-xs font-medium tabular-nums'>
																{formatPrice(detailOpt.value.price_input)}
																{' / '}
																{formatPrice(detailOpt.value.price_output)}
															</Text>
															<>
																<View class='h-0 w-1' />
																<Text class='text-[10px] text-muted-foreground'>
																	{store.getTranslation('chat.provider_selector.price_io_label')}
																</Text>
															</>
														</Text>
													</View>
													<View class='flex items-center justify-between gap-2'>
														<View class='shrink min-w-auto flex items-center gap-1.5 text-muted-foreground'>
															<Cpu class='h-3 w-3' />
															<Text class='shrink min-w-auto text-xs'>{store.getTranslation('chat.provider_selector.col_context')}</Text>
														</View>
														<Text class='shrink min-w-auto text-xs font-medium tabular-nums'>
															{formatContextFull(detailOpt.value.context_length)}{' '}
															{store.getTranslation('chat.provider_selector.context_tokens')}
														</Text>
													</View>
													<View class='flex items-center justify-between gap-2'>
														<View class='shrink min-w-auto flex items-center gap-1.5 text-muted-foreground'>
															<Clock class='h-3 w-3' />
															<Text class='shrink min-w-auto text-xs'>{store.getTranslation('chat.provider_selector.col_latency')}</Text>
														</View>
														<Text class='shrink min-w-auto text-right'>
															<Text class='text-xs font-medium tabular-nums'>{formatLatency(detailOpt.value.latency)}</Text>
															<>
																<View class='h-0 w-1' />
																<Text class='text-[10px] text-muted-foreground'>
																	{store.getTranslation('chat.provider_selector.latency_estimated')}
																</Text>
															</>
														</Text>
													</View>
													<View class='flex items-center justify-between gap-2'>
														<View class='shrink min-w-auto flex items-center gap-1.5 text-muted-foreground'>
															<Gauge class='h-3 w-3' />
															<Text class='shrink min-w-auto text-xs'>{store.getTranslation('chat.provider_selector.col_throughput')}</Text>
														</View>
														<Text class='shrink min-w-auto text-xs font-medium tabular-nums'>
															{formatThroughput(detailOpt.value.throughput)}
														</Text>
													</View>
													<View class='flex items-center justify-between gap-2'>
														<View class='shrink min-w-auto flex items-center gap-1.5 text-muted-foreground'>
															<Activity class='h-3 w-3' />
															<Text class='shrink min-w-auto text-xs'>{store.getTranslation('chat.provider_selector.col_uptime')}</Text>
														</View>
														<Text class='shrink min-w-auto text-xs font-medium tabular-nums'>{formatUptime(detailOpt.value.uptime)}</Text>
													</View>
												</View>
											</>
										}
									>
										<View class='border-border flex h-10 shrink-0 items-center gap-2 border-b px-4 sm:h-12'>
											<Sparkles class='h-4 w-4 text-muted-foreground shrink-0' />
											<Text class='shrink min-w-auto font-semibold text-sm'>{store.getTranslation('chat.provider_selector.automatic')}</Text>
										</View>
										<View class='shrink block space-y-1.5 px-4 py-2 text-xs sm:space-y-2.5 sm:py-3'>
											<If when={autoDetails.value}>
												<View class='flex items-center justify-between gap-2'>
													<View class='shrink min-w-auto flex items-center gap-1.5 text-muted-foreground'>
														<Tag class='h-3 w-3' />
														<Text class='shrink min-w-auto text-xs'>{store.getTranslation('chat.provider_selector.col_price')}</Text>
													</View>
													<Text class='shrink min-w-auto text-right'>
														<Text class='text-xs font-medium tabular-nums'>
															{formatPrice(autoDetails.value.price_input)}
															{' / '}
															{formatPrice(autoDetails.value.price_output)}
														</Text>
														<>
															<View class='h-0 w-1' />
															<Text class='text-[10px] text-muted-foreground'>
																{store.getTranslation('chat.provider_selector.price_io_label')}
															</Text>
														</>
													</Text>
												</View>
												<View class='flex items-center justify-between gap-2'>
													<View class='shrink min-w-auto flex items-center gap-1.5 text-muted-foreground'>
														<Cpu class='h-3 w-3' />
														<Text class='shrink min-w-auto text-xs'>{store.getTranslation('chat.provider_selector.col_context')}</Text>
													</View>
													<Text class='shrink min-w-auto text-xs font-medium tabular-nums'>
														{formatContextFull(autoDetails.value.context_length)}{' '}
														{store.getTranslation('chat.provider_selector.context_tokens')}
													</Text>
												</View>
												<View class='flex items-center justify-between gap-2'>
													<View class='shrink min-w-auto flex items-center gap-1.5 text-muted-foreground'>
														<Clock class='h-3 w-3' />
														<Text class='shrink min-w-auto text-xs'>{store.getTranslation('chat.provider_selector.col_latency')}</Text>
													</View>
													<Text class='shrink min-w-auto text-right'>
														<Text class='text-xs font-medium tabular-nums'>{formatLatency(autoDetails.value.latency)}</Text>
														<>
															<View class='h-0 w-1' />
															<Text class='text-[10px] text-muted-foreground'>
																{store.getTranslation('chat.provider_selector.latency_estimated')}
															</Text>
														</>
													</Text>
												</View>
												<View class='flex items-center justify-between gap-2'>
													<View class='shrink min-w-auto flex items-center gap-1.5 text-muted-foreground'>
														<Gauge class='h-3 w-3' />
														<Text class='shrink min-w-auto text-xs'>{store.getTranslation('chat.provider_selector.col_throughput')}</Text>
													</View>
													<Text class='shrink min-w-auto text-xs font-medium tabular-nums'>
														{formatThroughput(autoDetails.value.throughput)}
													</Text>
												</View>
											</If>
										</View>
									</If>
								</Scroll>
							</View>
						)}
					</PopupRoom>
				</PopoverContent>
			</Popover>
		</If>
	);
}
