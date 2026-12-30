import {View, Text, Scroll} from 'nsh';
import {each, Dynamic} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlButton, WideScroll, HtmlTable, HtmlCaption, HtmlThead, HtmlTr, HtmlTh, HtmlTbody, HtmlTd, WrapRow} from '../../ui/html';
import PricingSpecialRates from '../../components/pricing/SpecialRates';
import DeveloperModelRoutes from '../../components/developer/ModelRoutes';
import {ShadButton, ShadSkeleton, ShadInput, ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem} from '../../ui';
import {NuxtLink} from '../../lib/nuxt';
import {ArrowDown, ArrowUp, ChevronRight, Copy, Eye, FlaskConical, Image, Loader2, Network, Search, Sparkles, Wrench} from '../../lib/icons';
import {useIntersectionObserver} from '../../lib/vueuse';
import {useMainStore} from '../../stores';
import {useDeveloperStore} from '../../stores/developerStore';
import type {DeveloperModel} from '../../../legacy/types/developer';
import {CHAT_PROTOCOLS, DECISION_PROTOCOLS, MEDIA_PROTOCOLS} from '../../../legacy/types/generated/protocols';
import {ref, computed, watch, onMounted} from '../../lib/vue';
import {routesForType} from '../../utils/developer';
import {matchesWords} from '../../utils/search';
import {formatRange} from '../../../legacy/utils/pricing';
import type {ComponentProps} from '../../lib/vue';

type SortColumn = 'name' | 'type' | 'provider' | 'context' | 'input' | 'output';

export const meta: any = {titleKey: 'developer.nav.models', titleFallback: 'Models'};

export default function PagesDeveloperModels(props: ComponentProps) {
	const FEATURES = [
		{id: 'gateway', label: 'developer.models.filter_gateway', icon: Network, matches: (model: DeveloperModel) => model.gateway !== null},
		{id: 'tools', label: 'developer.models.filter_tools', icon: Wrench, matches: (model: DeveloperModel) => model.capabilities.includes('TOOLS')},
		{
			id: 'reasoning',
			label: 'developer.models.filter_reasoning',
			icon: Sparkles,
			matches: (model: DeveloperModel) => model.capabilities.some(capability => capability === 'REASONING' || capability.startsWith('REASONING_')),
		},
		{id: 'vision', label: 'developer.models.filter_vision', icon: Eye, matches: (model: DeveloperModel) => model.input_modalities.includes('IMAGE')},
		{id: 'image', label: 'developer.models.filter_image', icon: Image, matches: (model: DeveloperModel) => model.output_modalities.includes('IMAGE')},
	];

	const COLUMNS: {id: SortColumn; label: string; numeric?: boolean}[] = [
		{id: 'name', label: 'developer.models.name'},
		{id: 'type', label: 'developer.models.type'},
		{id: 'provider', label: 'developer.models.provider'},
		{id: 'context', label: 'developer.models.context', numeric: true},
		{id: 'input', label: 'developer.models.input', numeric: true},
		{id: 'output', label: 'developer.models.output', numeric: true},
	];

	const store = useMainStore();
	const developer = useDeveloperStore();

	const query = ref('');
	const providerFilter = ref('all');
	const teamFilter = ref('all');
	const typeFilter = ref('all');
	const nativeFilter = ref('all');
	const active = ref(new Set<string>());
	const sortBy = ref<SortColumn>('name');
	const sortDescending = ref(false);

	const types = computed(() => [...new Set(developer.models.map(model => model.type))].sort((a, b) => typeLabel(a).localeCompare(typeLabel(b))));

	function typeLabel(type: string): string {
		return store.getTranslation(`developer.model_type.${type}`);
	}

	const hasRoutes = computed(() => developer.models.some(model => model.routes.length > 0));

	const nativeProtocols = [...CHAT_PROTOCOLS, ...DECISION_PROTOCOLS, ...MEDIA_PROTOCOLS].filter(protocol => !['rerank_v2', 'stored_responses', 'conversations'].includes(protocol));

	const providers = computed(() => [...new Set(developer.models.flatMap(providersOf))].sort((a, b) => a.localeCompare(b)));

	const expanded = ref(new Set<string>());

	function toggleExpanded(id: string) {
		const next = new Set(expanded.value);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		expanded.value = next;
	}

	/** A gateway model is served by the providers of its targets. */
	function providersOf(model: DeveloperModel): string[] {
		return model.gateway ? [...new Set(model.gateway.targets.map(target => target.provider))] : [model.provider];
	}

	function knownPrice(value: string | null): number | null {
		const price = value === null ? null : Number(value);
		return price === null || Number.isNaN(price) || price < 0 ? null : price;
	}

	function sortValue(model: DeveloperModel, column: SortColumn): string | number | null {
		if (column === 'name') return model.display_name;
		if (column === 'type') return typeLabel(model.type);
		if (column === 'provider') return providersOf(model).join(', ');
		if (column === 'context') return model.context_length;
		return knownPrice(column === 'input' ? model.price_input : model.price_output);
	}

	const visible = computed(() => {
		const search = query.value.trim();
		const features = FEATURES.filter(feature => active.value.has(feature.id));
		const direction = sortDescending.value ? -1 : 1;
		return developer.models
			.filter(model => matchesWords([model.display_name, model.id, ...(model.gateway?.aliases ?? [])].join(' '), search))
			.filter(model => typeFilter.value === 'all' || model.type === typeFilter.value)
			.filter(model => providerFilter.value === 'all' || providersOf(model).includes(providerFilter.value))
			.filter(model => nativeFilter.value === 'all' || model.routes.some(route => route.native && route.inbound === nativeFilter.value))
			.filter(model => teamFilter.value === 'all' || model.team_ids.includes(teamFilter.value))
			.filter(model => features.every(feature => feature.matches(model)))
			.sort((a, b) => {
				const left = sortValue(a, sortBy.value);
				const right = sortValue(b, sortBy.value);
				if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
				if (typeof left === 'number' && typeof right === 'number') return (left - right) * direction;
				return String(left).localeCompare(String(right), undefined, {numeric: true}) * direction;
			});
	});

	const PAGE_SIZE = 100;
	const limit = ref(PAGE_SIZE);
	const shown = computed(() => visible.value.slice(0, limit.value));
	const more = ref<HTMLElement | null>(null);

	watch([query, providerFilter, teamFilter, typeFilter, nativeFilter, active, sortBy, sortDescending], () => {
		limit.value = PAGE_SIZE;
	});

	useIntersectionObserver(more, ([entry]) => {
		if (entry?.isIntersecting) limit.value += PAGE_SIZE;
	});

	function toggleFeature(id: string) {
		const next = new Set(active.value);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		active.value = next;
	}

	function sort(column: SortColumn) {
		sortDescending.value = sortBy.value === column && !sortDescending.value;
		sortBy.value = column;
	}

	function formatContext(value: number | null): string {
		if (!value) return '–';
		return value >= 1_000_000 ? `${Number((value / 1_000_000).toFixed(1))}M` : `${Math.round(value / 1000)}k`;
	}

	function formatPrice(value: string | null): string {
		const price = knownPrice(value);
		return price === null ? '–' : `$${Number(price.toFixed(4))}`;
	}

	function load() {
		developer.load().catch(() => {});
		developer.loadModels().catch(() => {});
	}

	onMounted(() => {
		developer.ensureLoaded().catch(() => {});
		developer.ensureModels().catch(() => {});
	});

	return (
		<View class='shrink min-w-auto block w-full space-y-4'>
			<View class='block'>
				<Text class='text-lg font-semibold text-foreground' role='header' accessibilityLevel={2}>
					{store.getTranslation('developer.models.title')}
				</Text>
				<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
					{store.getTranslation('developer.models.description')}
				</Text>
			</View>
			<If when={developer.error}>
				<View class='flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-4'>
					<Text class='shrink min-w-auto text-sm text-foreground' web={{element: 'p'}}>
						{store.getTranslation('developer.errors.load')}
					</Text>
					<ShadButton variant='outline' size='sm' onClick={load}>
						<Text class='shrink min-w-auto'>{store.getTranslation('common.refresh')}</Text>
					</ShadButton>
				</View>
			</If>
			<If
				when={!developer.modelsLoaded && !developer.error}
				else={
					<If
						when={developer.modelsLoaded && !developer.models.length}
						else={
							<If when={developer.modelsLoaded}>
								<View class='block space-y-2'>
									<View class='flex flex-col gap-2 md:flex-row md:items-center'>
										<View class='block relative min-w-0 flex-1'>
											<Search class='absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground' />
											<ShadInput
												class='pl-9'
												modelValue={query.value}
												onUpdateModelValue={($value: any) => {
													query.value = $value;
												}}
												autocomplete='off'
												testID='model-search'
												placeholder={store.getTranslation('developer.model_search.placeholder')}
												accessibilityLabel={store.getTranslation('developer.model_search.placeholder')}
											/>
										</View>
										<If when={types.value.length > 1}>
											<ShadSelect
												modelValue={typeFilter.value}
												onUpdateModelValue={($value: any) => {
													typeFilter.value = $value;
												}}
											>
												<ShadSelectTrigger
													class='w-full md:w-44'
													testID='model-type-filter'
													accessibilityLabel={store.getTranslation('developer.models.type')}
												>
													<ShadSelectValue />
												</ShadSelectTrigger>
												<ShadSelectContent>
													<ShadSelectItem value='all'>
														<Text>{store.getTranslation('developer.models.all_types')}</Text>
													</ShadSelectItem>
													<Each of={each(types.value)} key={type => type}>
														{type => (
															<ShadSelectItem value={type()}>
																<Text>{typeLabel(type())}</Text>
															</ShadSelectItem>
														)}
													</Each>
												</ShadSelectContent>
											</ShadSelect>
										</If>
										<If when={hasRoutes.value}>
											<ShadSelect
												modelValue={nativeFilter.value}
												onUpdateModelValue={($value: any) => {
													nativeFilter.value = $value;
												}}
											>
												<ShadSelectTrigger
													class='w-full md:w-52'
													testID='model-native-filter'
													accessibilityLabel={store.getTranslation('developer.models.native_filter_label')}
												>
													<ShadSelectValue />
												</ShadSelectTrigger>
												<ShadSelectContent>
													<ShadSelectItem value='all'>
														<Text>{store.getTranslation('developer.models.native_filter_all')}</Text>
													</ShadSelectItem>
													<Each of={each(nativeProtocols)} key={protocol => protocol}>
														{protocol => (
															<ShadSelectItem value={protocol()}>
																<Text>
																	{store.getTranslation('developer.models.native_filter', {
																		protocol: store.getTranslation(`developer.protocol.${protocol()}`),
																	})}
																</Text>
															</ShadSelectItem>
														)}
													</Each>
												</ShadSelectContent>
											</ShadSelect>
										</If>
										<If when={providers.value.length > 1}>
											<ShadSelect
												modelValue={providerFilter.value}
												onUpdateModelValue={($value: any) => {
													providerFilter.value = $value;
												}}
											>
												<ShadSelectTrigger class='w-full md:w-44' accessibilityLabel={store.getTranslation('developer.models.provider')}>
													<ShadSelectValue />
												</ShadSelectTrigger>
												<ShadSelectContent>
													<ShadSelectItem value='all'>
														<Text>{store.getTranslation('developer.models.all_providers')}</Text>
													</ShadSelectItem>
													<Each of={each(providers.value)} key={provider => provider}>
														{provider => (
															<ShadSelectItem value={provider()}>
																<Text>{provider()}</Text>
															</ShadSelectItem>
														)}
													</Each>
												</ShadSelectContent>
											</ShadSelect>
										</If>
										<If when={developer.teams.length > 1}>
											<ShadSelect
												modelValue={teamFilter.value}
												onUpdateModelValue={($value: any) => {
													teamFilter.value = $value;
												}}
											>
												<ShadSelectTrigger class='w-full md:w-44' accessibilityLabel={store.getTranslation('developer.models.team')}>
													<ShadSelectValue />
												</ShadSelectTrigger>
												<ShadSelectContent>
													<ShadSelectItem value='all'>
														<Text>{store.getTranslation('developer.models.all_teams')}</Text>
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
										</If>
									</View>
									<View class='flex flex-wrap items-center gap-1.5'>
										<Each of={each(FEATURES)} key={feature => feature.id}>
											{feature => (
												<HtmlButton
													class={cx(
														'border-border shrink min-w-auto inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors',
														active.value.has(feature().id)
															? 'border-primary bg-primary/10 text-foreground'
															: 'border-border text-muted-foreground hover:bg-accent/50 hover:text-foreground'
													)}
													type='button'
													testID={`model-filter-${feature().id}`}
													onClick={() => {
														toggleFeature(feature().id);
													}}
													accessibilityState={{pressed: active.value.has(feature().id)}}
												>
													<Dynamic class='h-3.5 w-3.5' is={feature().icon} />
													<Text class='shrink min-w-auto'>{store.getTranslation(feature().label)}</Text>
												</HtmlButton>
											)}
										</Each>
										<Text class='shrink min-w-auto ml-auto text-sm tabular-nums text-muted-foreground' testID='model-count'>
											{store.getTranslation('developer.models_count', {count: visible.value.length})}
										</Text>
									</View>
								</View>
								<If
									when={!visible.value.length}
									else={
										<WideScroll class='rounded-lg border border-border bg-card' contentClass='block'>
											<HtmlTable class='w-full min-w-[860px] text-sm'>
												<HtmlCaption class={cx('sr-only')}>
													<Text>{store.getTranslation('developer.models.title')}</Text>
												</HtmlCaption>
												<HtmlThead>
													<HtmlTr class='border-b border-border text-left text-xs text-muted-foreground'>
														<Each of={each(COLUMNS)} key={column => column.id}>
															{column => (
																<HtmlTh
																	class={cx('font-bold px-3 py-2 font-medium', column().numeric ? 'text-right' : '')}
																	scope='col'
																	aria-sort={
																		sortBy.value === column().id ? (sortDescending.value ? 'descending' : 'ascending') : undefined
																	}
																>
																	<Text>
																		<HtmlButton
																			class='inline-flex items-center gap-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm'
																			type='button'
																			testID={`model-sort-${column().id}`}
																			onClick={() => {
																				sort(column().id);
																			}}
																		>
																			<Text class='shrink min-w-auto'>{store.getTranslation(column().label)}</Text>
																			<If when={sortBy.value === column().id}>
																				<Dynamic
																					class='h-3 w-3'
																					is={sortDescending.value ? ArrowDown : ArrowUp}
																					accessibilityElementsHidden
																				/>
																			</If>
																		</HtmlButton>
																	</Text>
																</HtmlTh>
															)}
														</Each>
														<If when={hasRoutes.value}>
															<HtmlTh class='font-bold px-3 py-2 font-medium' scope='col'>
																<Text>{store.getTranslation('developer.models.routes')}</Text>
															</HtmlTh>
														</If>
														<HtmlTh class='font-bold px-3 py-2 font-medium' scope='col'>
															<Text>{store.getTranslation('developer.models.features')}</Text>
														</HtmlTh>
														<HtmlTh class='font-bold px-3 py-2' scope='col'>
															<Text class={cx('sr-only')}>{store.getTranslation('common.actions')}</Text>
														</HtmlTh>
													</HtmlTr>
												</HtmlThead>
												<HtmlTbody>
													<Each of={each(shown.value)} key={model => model.id}>
														{model => (
															<>
																<HtmlTr class='border-b border-border/60 last:border-b-0' testID={`model-row-${model().id}`}>
																	<HtmlTd class='max-w-80 px-3 py-2' nowrap>
																		<View class='flex items-center gap-1.5'>
																			<If when={model().gateway}>
																				<HtmlButton
																					class='inline-flex size-6 min-h-6 min-w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
																					type='button'
																					accessibilityLabel={store.getTranslation('developer.models.show_targets')}
																					testID={`model-targets-toggle-${model().id}`}
																					onClick={() => {
																						toggleExpanded(model().id);
																					}}
																					accessibilityState={{expanded: expanded.value.has(model().id)}}
																				>
																					<ChevronRight
																						class={cx(
																							'h-3.5 w-3.5 transition-transform',
																							expanded.value.has(model().id) ? 'rotate-90' : ''
																						)}
																						accessibilityElementsHidden
																					/>
																				</HtmlButton>
																			</If>
																			<Text
																				class='shrink truncate font-medium text-foreground'
																				accessibilityHint={model().display_name}
																				web={{element: 'p'}}
																			>
																				{model().display_name}
																			</Text>
																			<If when={model().gateway}>
																				<Text
																					class='min-w-auto shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary'
																					testID='model-gateway-badge'
																				>
																					{store.getTranslation('developer.models.gateway_badge')}
																				</Text>
																			</If>
																		</View>
																		<If
																			when={!model().gateway}
																			else={
																				<If when={model().gateway.aliases.length}>
																					<WrapRow class='mt-0.5 gap-1'>
																						<Each of={each(model().gateway.aliases)} key={alias => alias}>
																							{alias => (
																								<Text
																									class='shrink min-w-auto rounded bg-muted px-1 font-mono text-xs text-muted-foreground'
																									testID='model-gateway-alias'
																								>
																									{alias()}
																								</Text>
																							)}
																						</Each>
																					</WrapRow>
																				</If>
																			}
																		>
																			<Text
																				class='truncate font-mono text-xs text-muted-foreground'
																				accessibilityHint={model().id}
																				web={{element: 'p'}}
																			>
																				{model().id}
																			</Text>
																		</If>
																	</HtmlTd>
																	<HtmlTd class='whitespace-nowrap px-3 py-2' nowrap>
																		<Text>
																			<View
																				class='w-fit block rounded-md border border-border px-1.5 py-0.5 text-xs text-muted-foreground'
																				accessibilityHint={routesForType(model().type).join(', ')}
																				testID={`model-type-${model().id}`}
																			>
																				<Text>{typeLabel(model().type)}</Text>
																			</View>
																			<If when={model().type === 'chat' && model().output_modalities.includes('IMAGE')}>
																				<Image
																					class='ml-1.5 inline h-3.5 w-3.5 text-muted-foreground'
																					accessibilityHint={store.getTranslation('developer.models.filter_image')}
																				/>
																			</If>
																		</Text>
																	</HtmlTd>
																	<HtmlTd class='whitespace-nowrap px-3 py-2 text-muted-foreground' nowrap>
																		<Text>{providersOf(model()).join(', ')}</Text>
																	</HtmlTd>
																	<HtmlTd class='whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground' nowrap>
																		<Text>{formatContext(model().context_length)}</Text>
																	</HtmlTd>
																	<HtmlTd
																		class='whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground'
																		testID={`model-price-input-${model().id}`}
																		nowrap
																	>
																		<Text>{model().price ? formatRange(model().price.input) : formatPrice(model().price_input)}</Text>
																	</HtmlTd>
																	<HtmlTd class='whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground' nowrap>
																		<Text>
																			<View class='w-fit inline-flex items-center justify-end gap-1.5'>
																				<Text class='shrink min-w-auto'>
																					{model().price
																						? formatRange(model().price.output)
																						: formatPrice(model().price_output)}
																				</Text>
																				<PricingSpecialRates summary={model().price} />
																			</View>
																		</Text>
																	</HtmlTd>
																	<If when={hasRoutes.value}>
																		<HtmlTd class='px-3 py-2'>
																			<DeveloperModelRoutes routes={model().routes} />
																		</HtmlTd>
																	</If>
																	<HtmlTd class='px-3 py-2'>
																		<View class='flex gap-1.5 text-muted-foreground'>
																			<Each of={each(FEATURES.filter(entry => entry.matches(model())))} key={feature => feature.id}>
																				{feature => (
																					<Dynamic
																						class='h-3.5 w-3.5'
																						is={feature().icon}
																						accessibilityLabel={store.getTranslation(feature().label)}
																					/>
																				)}
																			</Each>
																		</View>
																	</HtmlTd>
																	<HtmlTd class='px-2 py-2'>
																		<View class='flex justify-end gap-0.5'>
																			<ShadButton
																				class='h-7 w-7'
																				variant='ghost'
																				size='icon'
																				accessibilityLabel={store.getTranslation('developer.models.copy_id')}
																				accessibilityHint={store.getTranslation('developer.models.copy_id')}
																				onClick={() => {
																					store.copyToClipboard(model().id);
																				}}
																			>
																				<Copy class='h-3.5 w-3.5' />
																			</ShadButton>
																			<If when={model().type === 'chat'}>
																				<ShadButton
																					class='h-7 w-7'
																					asChild
																					variant='ghost'
																					size='icon'
																					accessibilityHint={store.getTranslation('developer.models.try')}
																				>
																					<NuxtLink
																						to={{path: '/developer/playground', query: {model: model().id}}}
																						accessibilityLabel={store.getTranslation('developer.models.try')}
																					>
																						<FlaskConical class='h-3.5 w-3.5' />
																					</NuxtLink>
																				</ShadButton>
																			</If>
																		</View>
																	</HtmlTd>
																</HtmlTr>
																<If when={model().gateway && expanded.value.has(model().id)}>
																	<HtmlTr class='border-b border-border/60 bg-muted/30' testID={`model-targets-${model().id}`}>
																		<HtmlTd class='px-3 py-2' colspan={COLUMNS.length + (hasRoutes.value ? 3 : 2)}>
																			<Text class='mb-1 text-xs text-muted-foreground' web={{element: 'p'}}>
																				{store.getTranslation('developer.models.targets_hint')}
																			</Text>
																			<View class='block space-y-0.5' web={{element: 'ol'}}>
																				<Each of={each(model().gateway.targets)} key={(target, index) => target.id}>
																					{(target, index) => (
																						<View class='flex items-center gap-2 text-xs' web={{element: 'li'}}>
																							<Text class='shrink w-4 text-right tabular-nums text-muted-foreground'>
																								{index() + 1}
																								{'.'}
																							</Text>
																							<Text class='shrink min-w-auto text-foreground'>{target().display_name}</Text>
																							<Text class='shrink min-w-auto font-mono text-muted-foreground'>
																								{target().id}
																							</Text>
																							<Text class='shrink min-w-auto text-muted-foreground'>
																								{'· '}
																								{target().provider}
																							</Text>
																						</View>
																					)}
																				</Each>
																			</View>
																		</HtmlTd>
																	</HtmlTr>
																</If>
															</>
														)}
													</Each>
												</HtmlTbody>
											</HtmlTable>
										</WideScroll>
									}
								>
									<Text
										class='rounded-lg border border-dashed border-border bg-card py-10 text-center text-sm text-muted-foreground'
										web={{element: 'p'}}
									>
										{store.getTranslation('developer.model_search.empty')}
									</Text>
								</If>
								<If when={shown.value.length < visible.value.length}>
									<View
										class='flex justify-center py-2'
										ref={(el: any) => {
											more.value = dom(el);
										}}
										testID='model-list-more'
									>
										<Loader2 class='h-4 w-4 animate-spin text-muted-foreground' />
									</View>
								</If>
								<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
									{store.getTranslation('developer.models.price_hint')}
								</Text>
							</If>
						}
					>
						<Text class='rounded-lg border border-dashed border-border bg-card py-10 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
							{store.getTranslation(developer.teams.length ? 'developer.no_models' : 'developer.models.no_teams')}
						</Text>
					</If>
				}
			>
				<View class='block space-y-2'>
					<Each of={each(6)} key={n => n}>
						{n => <ShadSkeleton class='h-12 w-full' />}
					</Each>
				</View>
			</If>
		</View>
	);
}
