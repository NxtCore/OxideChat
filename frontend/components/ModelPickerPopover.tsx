import {View, Text, Scroll} from 'nsh';
import {useEmit, useModel, renderSlot, each} from '../lib/vue';
import {dom, IntersectionObserver} from '../lib/dom';
import {dismissMobileKeyboard} from '../lib/screen';
import {cx} from '../lib/utils';
import {HtmlDiv, HtmlButton, WideScroll} from '../ui/html';
import {ShadInput, ShadButton} from '../ui';
import {NuxtLink} from '../lib/nuxt';
import {Bot, Check, Loader2, Search} from '../lib/icons';
import ModelIcon from './ModelIcon';
import {ShadPopover as Popover, ShadPopoverContent as PopoverContent, ShadPopoverTrigger as PopoverTrigger} from '../ui';
import type {ModelPickerState} from '../composables/useModelPicker';
import {useMainStore} from '../stores';
import {useBudgetStore} from '../stores/budgetStore';
import {useModelStore} from '../stores/modelStore';
import {ADMIN_PROVIDERS_EDIT} from '../../legacy/types/generated/permissions';
import type {ModelList} from '../../legacy/types/chat';
import {computed, ref, watch, onUnmounted} from '../lib/vue';
import type {ComponentProps} from '../lib/vue';

export default function ModelPickerPopover(
	props: {
		/** The model list with its search, paging and filter, owned by the caller: `reactive(useModelPicker(...))`, or an object of the same shape over a list the page already holds. */
		picker: Pick<
			ModelPickerState,
			'models' | 'providers' | 'loading' | 'loadingMore' | 'searchQuery' | 'selectedFilter' | 'canLoadMore' | 'onSearchInput' | 'selectFilter'
		> & {loadMore: () => unknown};
		/** Shown in place of the models, when the caller has nothing to list. */
		empty?: string | null;
		isSelected?: (model: ModelList) => boolean;
		/** Marks the models the user's own budget blocks; off where an admin picks models for others. */
		showBudget?: boolean;
	} & ComponentProps
) {
	const emit = useEmit(props);
	const open = useModel<boolean>(props, 'open', {default: false});

	const store = useMainStore();
	const budgetStore = useBudgetStore();
	const modelStore = useModelStore();
	const canEditProviders = computed(() => store.hasPermission(ADMIN_PROVIDERS_EDIT));
	const showDefaultZeroModelGuidance = computed(
		() => props.picker.selectedFilter === 'all' && !props.picker.searchQuery.trim() && props.picker.models.length === 0 && modelStore.noModels
	);
	const isBlocked = (model: ModelList) => props.showBudget && budgetStore.isModelBlocked(model);
	const activeRow = ref<string | null>(null);
	const setActiveRow = (row: string) => (activeRow.value = row);
	watch(open, value => {
		if (!value) activeRow.value = null;
		else if (props.showBudget && budgetStore.myStatus?.blocked_model_ids.length) budgetStore.fetchMyBudget().catch(() => {});
	});

	const tabClass = (filter: string) => (props.picker.selectedFilter === filter ? 'bg-primary/20 text-primary' : 'text-muted-foreground hover:bg-accent');

	const scrollContainer = ref<HTMLElement | null>(null);
	const sentinel = ref<HTMLElement | null>(null);
	let observer: IntersectionObserver | null = null;

	function teardownObserver() {
		observer?.disconnect();
		observer = null;
	}

	watch(
		sentinel,
		element => {
			teardownObserver();
			if (!element || !scrollContainer.value) return;
			observer = new IntersectionObserver(entries => entries.some(entry => entry.isIntersecting) && props.picker.canLoadMore && props.picker.loadMore(), {
				root: scrollContainer.value,
				rootMargin: '50px',
			});
			observer.observe(element);
		},
		{flush: 'post'}
	);
	onUnmounted(teardownObserver);

	return (
		<Popover
			open={open.value}
			onUpdateOpen={($value: any) => {
				open.value = $value;
			}}
		>
			<PopoverTrigger asChild>{renderSlot(props.triggerSlot)}</PopoverTrigger>
			<PopoverContent class={cx('w-130 max-w-[calc(100vw-1rem)] overflow-hidden p-0')} align='start' sideOffset={8}>
				<View class='flex h-100 flex-col overflow-hidden'>
					<View class='shrink block border-b border-border p-2'>
						<View class='block relative'>
							<Search class='absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground' />
							<ShadInput
								class='h-8 pl-8 text-sm'
								modelValue={props.picker.searchQuery}
								type='text'
								accessibilityLabel={store.getTranslation('chat.model_selector.search_models')}
								placeholder={store.getTranslation('chat.model_selector.search_models')}
								onUpdateModelValue={($event: any) => {
									props.picker.onSearchInput(String($event));
								}}
							/>
						</View>
					</View>
					<Scroll
						keyboardShouldPersistTaps='handled'
						class='flex-1'
						contentClass='block'
						ref={(el: any) => {
							scrollContainer.value = dom(el);
						}}
					>
						{renderSlot(props.topSlot)}
						<If
							when={props.picker.loading}
							else={
								<>
									{renderSlot(props.beforeModelsSlot, {
										get activeRow() {
											return activeRow.value;
										},
										get setActiveRow() {
											return setActiveRow;
										},
									})}
									<If
										when={showDefaultZeroModelGuidance.value}
										else={
											<If when={props.empty}>
												<Text class='p-4 text-center text-sm text-muted-foreground'>{props.empty}</Text>
											</If>
										}
									>
										<View class='flex flex-col items-center gap-2 p-6 text-center' testID='model-picker-empty-guidance'>
											<Text class='shrink text-sm text-muted-foreground' web={{element: 'p'}}>
												{store.getTranslation(
													canEditProviders.value ? 'chat.model_selector.no_models_admin_hint' : 'chat.model_selector.no_models_user_hint'
												)}
											</Text>
											<If when={canEditProviders.value}>
												<ShadButton
													asChild
													size='sm'
													variant='outline'
													onClick={() => {
														open.value = false;
													}}
												>
													<NuxtLink to='/settings/providers/new'>
														<Text>{store.getTranslation('chat.empty_state.add_provider_cta')}</Text>
													</NuxtLink>
												</ShadButton>
											</If>
										</View>
									</If>
									<Each of={each(props.picker.models)} key={model => model.id}>
										{model => (
											<HtmlDiv
												class={cx('flex items-start gap-2 border-b border-border/50 px-3 py-2 transition-colors last:border-0', [
													isBlocked(model()) ? 'cursor-not-allowed opacity-50' : 'hover:bg-accent/50',
													props.isSelected?.(model()) ? 'bg-accent/30' : '',
												])}
												testID='picker-model'
												onPointerenter={() => {
													activeRow.value = model().id;
												}}
												onFocusin={() => {
													activeRow.value = model().id;
												}}
											>
												<HtmlButton
													class={cx(
														'flex min-w-0 flex-1 items-start gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
														isBlocked(model()) ? 'cursor-not-allowed' : 'cursor-pointer'
													)}
													type='button'
													onClick={() => {
														if (!isBlocked(model())) dismissMobileKeyboard();
														emit('select', model());
													}}
													accessibilityState={{disabled: isBlocked(model()) || undefined}}
												>
													<ModelIcon
														class='mt-0.5 text-muted-foreground'
														icon={model().icon}
														provider={model().provider?.name}
														modelId={model().model_id}
													/>
													<View class='block min-w-0 flex-1'>
														<View class='flex flex-wrap items-center gap-2'>
															<Text class='shrink min-w-auto text-sm font-medium'>{model().display_name}</Text>
															<If when={model().context_length}>
																<Text class='shrink min-w-auto rounded bg-accent px-1.5 py-0.5 text-xs text-accent-foreground'>
																	{Math.round(model().context_length / 1000)}k
																</Text>
															</If>
														</View>
														<Text class='mt-0.5 truncate text-xs text-muted-foreground' web={{element: 'p'}}>
															{model().model_id}
														</Text>
														<If when={isBlocked(model())}>
															<Text class='mt-1 text-xs text-destructive' testID='picker-model-budget-blocked' web={{element: 'p'}}>
																{budgetStore.blockedReasonText}
															</Text>
														</If>
													</View>
													<If when={props.isSelected?.(model())}>
														<Check class='mt-0.5 h-4 w-4 shrink-0 text-primary' accessibilityElementsHidden />
													</If>
												</HtmlButton>
												<If when={props.modelActionsSlot}>
													<View class='min-w-auto ml-1 flex shrink-0 items-center gap-1'>
														{renderSlot(props.modelActionsSlot, {
															get model() {
																return model();
															},
															get active() {
																return activeRow.value === model().id;
															},
														})}
													</View>
												</If>
											</HtmlDiv>
										)}
									</Each>
									<View
										class='flex h-1 items-center justify-center py-2'
										ref={(el: any) => {
											sentinel.value = dom(el);
										}}
									>
										<If when={props.picker.loadingMore}>
											<Loader2 class='h-4 w-4 animate-spin text-muted-foreground' accessibilityElementsHidden />
										</If>
									</View>
								</>
							}
						>
							<View class='flex items-center justify-center py-8 text-muted-foreground'>
								<Loader2 class='h-5 w-5 animate-spin' accessibilityElementsHidden />
							</View>
						</If>
					</Scroll>
					<WideScroll class='shrink border-t border-border' contentClass='flex items-center gap-2 p-2'>
						<HtmlButton
							class={cx(
								'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
								tabClass('all')
							)}
							type='button'
							accessibilityLabel={store.getTranslation('chat.model_selector.all_models')}
							onClick={() => {
								props.picker.selectFilter('all');
							}}
							accessibilityState={{pressed: props.picker.selectedFilter === 'all'}}
						>
							<Bot class='h-5 w-5' accessibilityElementsHidden />
						</HtmlButton>
						{renderSlot(props.tabsSlot, {
							get tabClass() {
								return tabClass;
							},
						})}
						<View class='block h-6 w-px shrink-0 bg-border' />
						<Each of={each(props.picker.providers)} key={provider => provider.id}>
							{provider => (
								<HtmlButton
									class={cx(
										'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
										tabClass(provider().id)
									)}
									type='button'
									accessibilityLabel={provider().name}
									accessibilityHint={provider().name}
									onClick={() => {
										props.picker.selectFilter(provider().id);
									}}
									accessibilityState={{pressed: props.picker.selectedFilter === provider().id}}
								>
									<ModelIcon provider={provider().name} />
								</HtmlButton>
							)}
						</Each>
						<View class='min-w-auto block flex-1' />
						{renderSlot(props.footerEndSlot)}
					</WideScroll>
				</View>
			</PopoverContent>
		</Popover>
	);
}
