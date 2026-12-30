import {Text} from 'nsh';
import {withDefaults, useEmit, each, Dynamic} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import type {Component} from '../../lib/vue';
import {ChevronDown, Wand2, X} from '../../lib/icons';
import ModelIcon from '../ModelIcon';
import ModelPickerPopover from '../ModelPickerPopover';
import {useModelPicker} from '../../composables/useModelPicker';
import {useMainStore} from '../../stores';
import {matchesWords} from '../../utils/search';
import type {ModelList, PaginatedResponse} from '../../../legacy/types/chat';
import {modelsPath} from '../../composables/api/models';
import {ref, reactive, computed, watch} from '../../lib/vue';
import {useNuxtApp} from '../../lib/nuxt';
import type {ComponentProps} from '../../lib/vue';

export default function SettingsDefaultModelPicker(
	__props: {
		modelValue: string | null;
		endpoint?: string;
		providerEndpoint?: string;
		selectedModelEndpoint?: string;
		disabled?: boolean;
		placeholder?: string;
		valueMode?: 'model_id' | 'uuid';
		params?: Record<string, string>;
		/** Presets offered above the models; picking one emits `preset` instead of a model. */
		presets?: {id: string; name: string}[];
		/** Headings of the presets and models sections, when the presets are something else. */
		presetsTitle?: string;
		modelsTitle?: string;
		/** Icon for items in the presets section; defaults to the preset wand. */
		presetsIcon?: Component;
		/** Shown as the choice while no model is selected, e.g. the preset picked instead. */
		selectedLabel?: string;
	} & ComponentProps
) {
	const props = withDefaults(__props, {
		presets: () => [],
		presetsTitle: undefined,
		modelsTitle: undefined,
		presetsIcon: () => Wand2,
		selectedLabel: undefined,
		params: undefined,
		endpoint: modelsPath,
		providerEndpoint: undefined,
		selectedModelEndpoint: undefined,
		disabled: false,
		placeholder: undefined,
		valueMode: 'model_id',
	});

	const emit = useEmit(__props);

	const store = useMainStore();
	const isOpen = ref(false);
	const picker = reactive(useModelPicker({endpoint: props.endpoint, providerEndpoint: props.providerEndpoint, params: props.params}));

	const effectivePlaceholder = computed(() => props.placeholder ?? store.getTranslation('settings.teams.use_global_default'));
	const modelValueFor = (model: ModelList) => (props.valueMode === 'uuid' ? model.id : model.model_id);
	const isSelected = (model: ModelList) => modelValueFor(model) === props.modelValue;

	const selectedModel = ref<ModelList | null>(null);
	watch(selectedModel, model => emit('selected', model));

	watch(
		() => props.modelValue,
		async value => {
			if (!value) {
				selectedModel.value = null;
				return;
			}
			const loaded = picker.models.find(model => modelValueFor(model) === value);
			if (loaded) {
				selectedModel.value = loaded;
				return;
			}
			try {
				const {$customFetch} = useNuxtApp();
				const model =
					props.valueMode === 'uuid' && props.selectedModelEndpoint
						? await $customFetch<ModelList>(`${props.selectedModelEndpoint}/${value}`)
						: ((await $customFetch<PaginatedResponse<ModelList>>(props.endpoint, {params: {query: value, size: '50'}})).items.find(
								item => modelValueFor(item) === value
							) ?? null);
				if (props.modelValue === value) selectedModel.value = model;
			} catch {
				if (props.modelValue === value) selectedModel.value = null;
			}
		},
		{immediate: true}
	);

	watch(isOpen, async open => {
		if (!open) return;
		await picker.init();
		if (props.modelValue) selectedModel.value = picker.models.find(isSelected) ?? selectedModel.value;
	});

	const matchingPresets = computed(() => props.presets.filter(preset => matchesWords(preset.name, picker.searchQuery.trim())));

	function selectPreset(id: string) {
		emit('preset', id);
		isOpen.value = false;
	}

	function selectModel(model: ModelList | null) {
		emit('update:modelValue', model ? modelValueFor(model) : null);
		isOpen.value = false;
	}

	return (
		<ModelPickerPopover
			open={isOpen.value}
			onUpdateOpen={($value: any) => {
				isOpen.value = $value;
			}}
			picker={picker}
			empty={picker.models.length === 0 ? store.getTranslation('chat.model_selector.no_models') : null}
			isSelected={isSelected}
			showBudget={props.endpoint === modelsPath}
			onSelect={selectModel}
			triggerSlot={() => (
				<HtmlButton
					class='flex w-full items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50'
					type='button'
					disabled={props.disabled}
				>
					<ModelIcon
						class='text-muted-foreground'
						icon={selectedModel.value?.icon}
						provider={selectedModel.value?.provider?.name}
						modelId={selectedModel.value?.model_id}
						size='h-4 w-4'
					/>
					<Text class={cx('flex-1 truncate text-left', selectedModel.value || props.selectedLabel ? '' : 'text-muted-foreground')}>
						{selectedModel.value?.display_name ?? props.selectedLabel ?? effectivePlaceholder.value}
					</Text>
					<ChevronDown class='h-4 w-4 shrink-0 text-muted-foreground' accessibilityElementsHidden />
				</HtmlButton>
			)}
			topSlot={() => (
				<HtmlButton
					class='flex w-full cursor-pointer items-center gap-3 border-b border-border/50 px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
					type='button'
					onClick={() => {
						selectModel(null);
					}}
				>
					<X class='h-4 w-4 shrink-0' accessibilityElementsHidden />
					<Text class='shrink min-w-auto'>{effectivePlaceholder.value}</Text>
				</HtmlButton>
			)}
			beforeModelsSlot={
				matchingPresets.value.length > 0
					? () => (
							<>
								<Text class='px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground' web={{element: 'p'}}>
									{props.presetsTitle ?? store.getTranslation('presets.picker.section')}
								</Text>
								<Each of={each(matchingPresets.value)} key={preset => preset.id}>
									{preset => (
										<HtmlButton
											class='flex w-full cursor-pointer items-center gap-3 border-b border-border/50 px-3 py-2 text-left transition-colors hover:bg-accent/50'
											type='button'
											testID='picker-preset'
											data-preset-id={preset().id}
											onClick={() => {
												selectPreset(preset().id);
											}}
										>
											<Dynamic class='h-5 w-5 shrink-0 text-primary' is={props.presetsIcon} />
											<Text class='shrink min-w-auto text-sm font-medium'>{preset().name}</Text>
										</HtmlButton>
									)}
								</Each>
								<Text class='px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground' web={{element: 'p'}}>
									{props.modelsTitle ?? store.getTranslation('presets.picker.models_section')}
								</Text>
							</>
						)
					: undefined
			}
		/>
	);
}
