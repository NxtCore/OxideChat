import {View, Text, Scroll} from 'nsh';
import {each, unref} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton, HtmlDiv, HtmlImg} from '../../ui/html';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription} from '../../ui';
import {Star, Bookmark, BookmarkPlus, ChevronDown, Wrench, Sparkles, Eye, Pencil, ScrollText, Wand2, Gauge, Swords} from '../../lib/icons';
import ModelIcon from '../ModelIcon';
import ChonkCat from './ChonkCat';
import ModelPickerPopover from '../ModelPickerPopover';
import {sessionEpoch} from '../../../legacy/utils/inflight';
import type {ModelList, UpdatePreferencesRequest} from '../../../legacy/types/chat';
import type {PresetResponse} from '../../../legacy/types/presets';
import {usePresetStore} from '../../stores/presetStore';
import {useChatStore} from '../../stores/chatStore';
import {useModelStore} from '../../stores/modelStore';
import {usePreferencesStore} from '../../stores/preferencesStore';
import {useBudgetStore} from '../../stores/budgetStore';
import {useMainStore} from '../../stores';
import {useModelPicker} from '../../composables/useModelPicker';
import {cn} from '../../lib/utils';
import RowTooltip from './RowTooltip';
import {useEasterEggs} from '../../composables/useEasterEggs';
import {computed, ref, reactive, watch} from '../../lib/vue';
import {usePresetActions} from '../../composables/usePresetActions';
import {isArena, isPresetBudgetBlocked, hasLevels, presetLevelLabel, presetAsModel, presetScopeLabel} from '../../../legacy/utils/presets';
import {modelProviderOptions} from '../../composables/api/models';
import {chonkOf} from '../../utils/easterEggs';
import type {ComponentProps} from '../../lib/vue';

export default function ChatModelSelector(
	props: {
		class?: string;
	} & ComponentProps
) {
	const chatStore = useChatStore();
	const modelStore = useModelStore();
	const presetStore = usePresetStore();
	const preferencesStore = usePreferencesStore();
	const budgetStore = useBudgetStore();
	const store = useMainStore();
	const easterEggs = useEasterEggs();

	const selected = computed(() => modelStore.selectedModel);
	const fullName = computed(() => modelStore.selectedModel?.display_name || store.getTranslation('chat.model_selector.select_model'));
	const shortName = computed(() => {
		const model = modelStore.selectedModel;
		if (!model || model.preset) return fullName.value;
		return model.display_name.replace(/^[^:]+:\s+/, '') || model.display_name;
	});

	const isOpen = ref(false);
	const picker = reactive(useModelPicker());

	const activeChatId = computed(() => chatStore.activeChat?.id);

	let pickerLoaded = false;
	watch(
		() => modelStore.models,
		() => (pickerLoaded = false)
	);

	watch(isOpen, async open => {
		if (open) {
			presetStore.ensurePresets();
			if (!pickerLoaded) {
				pickerLoaded = true;
				await picker.init();
			}
		} else {
			if (picker.clearSearch()) pickerLoaded = false;
		}
	});

	const {canCreate: canCreatePresets, openSettings, saveAsPreset} = usePresetActions();
	const instructionsPreset = ref<PresetResponse | null>(null);

	function savePreset() {
		isOpen.value = false;
		saveAsPreset();
	}

	function editPreset(preset: PresetResponse) {
		isOpen.value = false;
		openSettings(`/settings/${isArena(preset) ? 'arenas' : 'presets'}/${preset.id}`);
	}

	function showInstructions(preset: PresetResponse) {
		isOpen.value = false;
		instructionsPreset.value = preset;
	}

	function matchingPresets(own: string, arenas: boolean): PresetResponse[] {
		const filter = picker.selectedFilter;
		if (filter !== 'all' && filter !== own && filter !== 'favorites') return [];
		const needle = picker.searchQuery.trim().toLowerCase();
		return presetStore.presets.filter(preset => {
			if (isArena(preset) !== arenas) return false;
			if (filter === 'favorites' && !isFavoriteKey(preset.key)) return false;
			if (!needle) return true;
			return `${preset.name} ${preset.key} ${preset.description ?? ''}`.toLowerCase().includes(needle);
		});
	}

	const visiblePresets = computed(() => matchingPresets('presets', false));
	const presetSections = computed(() =>
		[
			{key: 'presets', label: 'presets.picker.section', items: visiblePresets.value},
			{key: 'arenas', label: 'presets.arena.picker_section', items: matchingPresets('arenas', true)},
		].filter(section => section.items.length > 0)
	);
	const arenaCount = computed(() => presetStore.presets.filter(isArena).length);
	const presetOnlyFilter = computed(() => picker.selectedFilter === 'presets' || picker.selectedFilter === 'arenas');
	const emptyText = computed(() => {
		if (picker.selectedFilter === 'presets' && visiblePresets.value.length === 0) return store.getTranslation('presets.picker.empty');
		if (!presetOnlyFilter.value && picker.models.length === 0 && presetSections.value.length === 0) return store.getTranslation('chat.model_selector.no_models');
		return null;
	});

	const showSectionHeaders = computed(() => !presetOnlyFilter.value);

	function isPresetBlocked(preset: PresetResponse): boolean {
		return !!presetProblem(preset);
	}

	function presetProblem(preset: PresetResponse): string | null {
		if (preset.unavailable) return store.getTranslation(`presets.unavailable.${preset.unavailable}`);
		if (isPresetBudgetBlocked(preset, budgetStore.isModelBlocked)) return budgetStore.blockedReasonText;
		return null;
	}

	function presetSubtitle(preset: PresetResponse): string {
		if (isArena(preset)) return store.getTranslation('presets.arena.picker_subtitle', {count: String(preset.levels.length)});
		if (hasLevels(preset)) return preset.levels.map(level => presetLevelLabel(level, store.getTranslation)).join(' · ');
		return preset.base_model ? store.getTranslation('presets.picker.on_model', {model: preset.base_model.display_name}) : preset.key;
	}

	function selectPreset(preset: PresetResponse) {
		const problem = presetProblem(preset);
		if (problem) {
			store.toast(problem, {type: 'warning'});
			return;
		}
		const current = modelStore.selectedModel;
		const model = presetAsModel(preset, current?.preset?.id === preset.id ? current.level?.key : null, budgetStore.isModelBlocked);
		if (!model) return;
		modelStore.setSelectedModel(model);
		isOpen.value = false;
	}

	function isFavoriteKey(key: string): boolean {
		return store.preferences?.favorite_model_keys?.includes(key) ?? false;
	}

	async function togglePresetFavorite(key: string) {
		const current = store.preferences?.favorite_model_keys ?? [];
		const next = current.includes(key) ? current.filter(k => k !== key) : [...current, key];
		await preferencesStore.updatePreferences({favorite_model_keys: next});
	}

	function isDefaultKey(key: string): boolean {
		return store.preferences?.default_model_key === key;
	}

	async function toggleDefaultKey(key: string) {
		await preferencesStore.updatePreferences({default_model_key: isDefaultKey(key) ? null : key, default_provider_slug: null});
	}

	function selectModel(model: ModelList) {
		if (budgetStore.isModelBlocked(model)) {
			store.toast(budgetStore.blockedReasonText, {type: 'warning'});
			return;
		}
		modelStore.setSelectedModel(model);
		isOpen.value = false;
	}

	function toggleFavorite(model: ModelList) {
		const newVal = !model.is_favorite;
		const idx = picker.models.findIndex(m => m.id === model.id);
		if (idx !== -1) picker.models[idx] = {...picker.models[idx]!, is_favorite: newVal};
		modelStore.toggleFavoriteModel(model.id);
	}

	function isDefaultModel(model: ModelList): boolean {
		return store.preferences?.default_model_key === model.model_id;
	}

	async function toggleDefault(model: ModelList) {
		const epoch = sessionEpoch();
		const wasDefault = isDefaultModel(model);
		const newKey = wasDefault ? null : model.model_id;
		const update: UpdatePreferencesRequest = {default_model_key: newKey};

		if (wasDefault) {
			update.default_provider_slug = null;
		} else {
			const currentProviderSlug = store.preferences?.default_provider_slug ?? null;
			if (currentProviderSlug) {
				let available = false;
				let checkedAvailability = false;
				try {
					const res = await modelProviderOptions<{options?: {provider_slug: string | null}[]}>(model.id);
					available = (res.options ?? []).some(o => (o.provider_slug ?? '') === currentProviderSlug);
					checkedAvailability = true;
				} catch (e) {
					if (epoch !== sessionEpoch()) return;
					console.error('Failed to check provider availability for default model:', e);
				}
				if (checkedAvailability && !available) {
					update.default_provider_slug = null;
				}
			}
		}

		if (epoch === sessionEpoch()) await preferencesStore.updatePreferences(update);
	}

	return (
		<>
			<ModelPickerPopover
				open={isOpen.value}
				onUpdateOpen={($value: any) => {
					isOpen.value = $value;
				}}
				picker={picker}
				empty={emptyText.value}
				showBudget
				onSelect={selectModel}
				triggerSlot={() => (
					<HtmlButton
						class={cx(
							cn(
								'flex min-w-0 items-center gap-2 px-2 py-1 rounded-md hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
								props.class
							)
						)}
						type='button'
						testID='model-selector'
						accessibilityHint={fullName.value}
						accessibilityLabel={fullName.value}
					>
						<If
							when={!selected.value?.icon && isArena(selected.value?.preset)}
							else={
								<If
									when={!selected.value?.icon && selected.value?.preset}
									else={
										<ModelIcon
											icon={selected.value?.icon}
											provider={selected.value?.provider.name}
											modelId={selected.value?.model_id}
											size='h-4 w-4'
											fallback={false}
										/>
									}
								>
									<Wand2 class='h-4 w-4 shrink-0 text-primary' accessibilityElementsHidden />
								</If>
							}
						>
							<Swords class='h-4 w-4 shrink-0 text-primary' testID='model-selector-arena' accessibilityElementsHidden />
						</If>
						<Text class='shrink min-w-0 truncate text-xs font-medium' testID='model-selector-label'>
							{shortName.value}
						</Text>
						<ChevronDown class='h-3 w-3 shrink-0 text-muted-foreground' accessibilityElementsHidden />
					</HtmlButton>
				)}
				beforeModelsSlot={(slot: any) => (
					<Each of={each(presetSections.value)} key={(section, sectionIndex) => section.key}>
						{(section, sectionIndex) => (
							<>
								<If when={showSectionHeaders.value}>
									<Text class='px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation(section().label)}
									</Text>
								</If>
								<Each of={each(section().items)} key={preset => preset.id}>
									{preset => (
										<HtmlDiv
											class={cx(
												'flex items-start gap-2 px-3 py-2 transition-colors border-b border-border/50',
												isPresetBlocked(preset()) ? 'opacity-50 cursor-not-allowed' : 'hover:bg-accent/50'
											)}
											testID={isArena(preset()) ? 'picker-arena' : 'picker-preset'}
											data-preset-key={preset().key}
											onPointerenter={() => {
												slot.setActiveRow(preset().key);
											}}
											onFocusin={() => {
												slot.setActiveRow(preset().key);
											}}
										>
											<HtmlButton
												class={cx(
													'flex min-w-0 flex-1 items-start gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
													isPresetBlocked(preset()) ? 'cursor-not-allowed' : 'cursor-pointer'
												)}
												type='button'
												onClick={() => {
													selectPreset(preset());
												}}
												accessibilityState={{disabled: isPresetBlocked(preset()) || undefined}}
											>
												<If
													when={preset().icon}
													else={
														<If when={isArena(preset())} else={<Wand2 class='h-5 w-5 mt-0.5 text-primary' accessibilityElementsHidden />}>
															<Swords class='h-5 w-5 mt-0.5 text-primary' accessibilityElementsHidden />
														</If>
													}
												>
													<HtmlImg class='shrink h-5 w-5 mt-0.5 rounded-md bg-muted object-cover' src={preset().icon} alt='' />
												</If>
												<View class='block flex-1 min-w-0'>
													<View class='flex items-center gap-2 flex-wrap'>
														<Text class='shrink min-w-auto font-medium text-sm'>{preset().name}</Text>
														<Text class='shrink min-w-auto px-1.5 py-0.5 text-xs rounded bg-primary/10 text-primary'>
															{presetScopeLabel(preset(), store.getTranslation)}
														</Text>
														<If when={hasLevels(preset()) && !isArena(preset())}>
															<View
																class='shrink min-w-auto inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground'
																testID='picker-preset-levels-badge'
															>
																<Gauge class='h-3 w-3' accessibilityElementsHidden />
																<Text class='shrink min-w-auto'>
																	{store.getTranslation('presets.picker.levels', {count: String(preset().levels.length)})}
																</Text>
															</View>
														</If>
													</View>
													<Text class='text-xs text-muted-foreground mt-0.5 truncate' web={{element: 'p'}}>
														{presetSubtitle(preset())}
													</Text>
													<If when={presetProblem(preset())}>
														<Text class='text-xs text-destructive mt-1' web={{element: 'p'}}>
															{presetProblem(preset())}
														</Text>
													</If>
												</View>
											</HtmlButton>
											<View class='min-w-auto flex shrink-0 items-center gap-1 ml-1'>
												<If when={preset().system_prompt}>
													<RowTooltip active={slot.activeRow === preset().key} text={store.getTranslation('presets.menu.view_instructions')}>
														<HtmlButton
															class='inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
															type='button'
															accessibilityLabel={store.getTranslation('presets.menu.view_instructions')}
															testID='picker-preset-instructions'
															onClick={() => {
																showInstructions(preset());
															}}
														>
															<ScrollText class='h-4 w-4' accessibilityElementsHidden />
														</HtmlButton>
													</RowTooltip>
												</If>
												<If when={preset().can_edit}>
													<RowTooltip active={slot.activeRow === preset().key} text={store.getTranslation('presets.menu.edit')}>
														<HtmlButton
															class='inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
															type='button'
															accessibilityLabel={store.getTranslation('presets.menu.edit')}
															testID='picker-preset-edit'
															onClick={() => {
																editPreset(preset());
															}}
														>
															<Pencil class='h-4 w-4' accessibilityElementsHidden />
														</HtmlButton>
													</RowTooltip>
												</If>
												<RowTooltip active={slot.activeRow === preset().key} text={store.getTranslation('chat.model_selector.toggle_default')}>
													<HtmlButton
														class='inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
														type='button'
														accessibilityLabel={store.getTranslation('chat.model_selector.toggle_default')}
														onClick={() => {
															toggleDefaultKey(preset().key);
														}}
														accessibilityState={{pressed: isDefaultKey(preset().key)}}
													>
														<Bookmark
															class={cx('h-4 w-4', isDefaultKey(preset().key) ? 'fill-primary stroke-primary' : '')}
															accessibilityElementsHidden
														/>
													</HtmlButton>
												</RowTooltip>
												<RowTooltip active={slot.activeRow === preset().key} text={store.getTranslation('chat.model_selector.toggle_favorite')}>
													<HtmlButton
														class='inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
														type='button'
														accessibilityLabel={store.getTranslation('chat.model_selector.toggle_favorite')}
														onClick={() => {
															togglePresetFavorite(preset().key);
														}}
														accessibilityState={{pressed: isFavoriteKey(preset().key)}}
													>
														<Star
															class={cx('h-4 w-4', isFavoriteKey(preset().key) ? 'fill-primary stroke-primary' : '')}
															accessibilityElementsHidden
														/>
													</HtmlButton>
												</RowTooltip>
											</View>
										</HtmlDiv>
									)}
								</Each>
								<If when={showSectionHeaders.value && picker.models.length > 0 && sectionIndex() === presetSections.value.length - 1}>
									<Text class='px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('presets.picker.models_section')}
									</Text>
								</If>
							</>
						)}
					</Each>
				)}
				modelActionsSlot={(slot: any) => (
					<>
						<If when={slot.active && unref(easterEggs).enabled.value && chonkOf(slot.model)}>
							<ChonkCat class='chonk-peek h-5' kind={chonkOf(slot.model)!} display={chonkOf(slot.model) === 'nano'} />
						</If>
						<If when={slot.model.capabilities.length > 0}>
							<View class='flex items-center p-0.5 gap-0.5 rounded-4xl bg-muted'>
								<If when={slot.model.capabilities.includes('TOOLS')}>
									<RowTooltip active={slot.active} text={store.getTranslation('chat.model_selector.tool_calling')}>
										<HtmlButton
											class='inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
											type='button'
											accessibilityLabel={store.getTranslation('chat.model_selector.tool_calling')}
										>
											<Wrench class='h-4 w-4' accessibilityElementsHidden />
										</HtmlButton>
									</RowTooltip>
								</If>
								<If when={modelStore.hasReasoningCapability(slot.model)}>
									<RowTooltip active={slot.active} text={store.getTranslation('chat.model_selector.reasoning_capable')}>
										<HtmlButton
											class='inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
											type='button'
											accessibilityLabel={store.getTranslation('chat.model_selector.reasoning_capable')}
										>
											<Sparkles class='h-4 w-4' accessibilityElementsHidden />
										</HtmlButton>
									</RowTooltip>
								</If>
								<If when={modelStore.hasVisionCapability(slot.model)}>
									<RowTooltip active={slot.active} text={store.getTranslation('chat.model_selector.vision_capable')}>
										<HtmlButton
											class='inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
											type='button'
											accessibilityLabel={store.getTranslation('chat.model_selector.vision_capable')}
										>
											<Eye class='h-4 w-4' accessibilityElementsHidden />
										</HtmlButton>
									</RowTooltip>
								</If>
							</View>
						</If>
						<RowTooltip active={slot.active} text={store.getTranslation('chat.model_selector.toggle_default')}>
							<HtmlButton
								class='inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
								type='button'
								accessibilityLabel={store.getTranslation('chat.model_selector.toggle_default')}
								onClick={() => {
									toggleDefault(slot.model);
								}}
								accessibilityState={{pressed: isDefaultModel(slot.model)}}
							>
								<If when={isDefaultModel(slot.model)} else={<Bookmark class='h-4 w-4' accessibilityElementsHidden />}>
									<Bookmark class='h-4 w-4 fill-primary stroke-primary' accessibilityElementsHidden />
								</If>
							</HtmlButton>
						</RowTooltip>
						<RowTooltip active={slot.active} text={store.getTranslation('chat.model_selector.toggle_favorite')}>
							<HtmlButton
								class='inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
								type='button'
								accessibilityLabel={store.getTranslation('chat.model_selector.toggle_favorite')}
								onClick={() => {
									toggleFavorite(slot.model);
								}}
								accessibilityState={{pressed: modelStore.isFavoriteModel(slot.model)}}
							>
								<If when={modelStore.isFavoriteModel(slot.model)} else={<Star class='h-4 w-4' accessibilityElementsHidden />}>
									<Star class='h-4 w-4 fill-primary stroke-primary' accessibilityElementsHidden />
								</If>
							</HtmlButton>
						</RowTooltip>
					</>
				)}
				tabsSlot={(slot: any) => (
					<>
						<HtmlButton
							class={cx(
								'shrink-0 w-10 h-10 flex items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
								slot.tabClass('favorites')
							)}
							type='button'
							accessibilityLabel={store.getTranslation('chat.model_selector.favorites')}
							onClick={() => {
								picker.selectFilter('favorites');
							}}
							accessibilityState={{pressed: picker.selectedFilter === 'favorites'}}
						>
							<Star class={cx('h-5 w-5', picker.selectedFilter === 'favorites' ? 'fill-primary' : '')} accessibilityElementsHidden />
						</HtmlButton>
						<HtmlButton
							class={cx(
								'shrink-0 w-10 h-10 flex items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
								slot.tabClass('presets')
							)}
							type='button'
							testID='picker-presets-tab'
							accessibilityLabel={store.getTranslation('presets.picker.tab')}
							accessibilityHint={store.getTranslation('presets.picker.tab')}
							onClick={() => {
								picker.selectFilter('presets');
							}}
							accessibilityState={{pressed: picker.selectedFilter === 'presets'}}
						>
							<Wand2 class='h-5 w-5' accessibilityElementsHidden />
						</HtmlButton>
						<If when={arenaCount.value > 0}>
							<HtmlButton
								class={cx(
									'shrink-0 w-10 h-10 flex items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
									slot.tabClass('arenas')
								)}
								type='button'
								testID='picker-arenas-tab'
								accessibilityLabel={store.getTranslation('presets.arena.picker_section')}
								accessibilityHint={store.getTranslation('presets.arena.picker_section')}
								onClick={() => {
									picker.selectFilter('arenas');
								}}
								accessibilityState={{pressed: picker.selectedFilter === 'arenas'}}
							>
								<Swords class='h-5 w-5' accessibilityElementsHidden />
							</HtmlButton>
						</If>
					</>
				)}
				footerEndSlot={() => (
					<If when={unref(canCreatePresets)}>
						<HtmlButton
							class='shrink-0 inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground'
							type='button'
							testID='picker-save-preset'
							accessibilityHint={store.getTranslation('presets.picker.save_hint')}
							onClick={savePreset}
						>
							<BookmarkPlus class='h-3.5 w-3.5' />
							<Text class='shrink min-w-auto'>{store.getTranslation('presets.menu.save_as')}</Text>
						</HtmlButton>
					</If>
				)}
			/>
			<ShadDialog open={!!instructionsPreset.value} onUpdateOpen={open => !open && (instructionsPreset.value = null)}>
				<ShadDialogContent class='max-w-2xl'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('presets.menu.instructions_title', {preset: instructionsPreset.value?.name ?? ''})}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('presets.menu.instructions_description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<Scroll
						keyboardShouldPersistTaps='handled'
						class={cx('font-mono max-h-[60vh] whitespace-pre-wrap rounded-lg bg-muted text-xs text-foreground')}
						contentClass='block p-3'
						testID='preset-instructions'
					>
						<Text>{instructionsPreset.value?.system_prompt}</Text>
					</Scroll>
				</ShadDialogContent>
			</ShadDialog>
		</>
	);
}
