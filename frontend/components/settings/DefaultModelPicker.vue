<template>
	<ModelPickerPopover v-model:open="isOpen" :picker="picker" :empty="picker.models.length === 0 ? store.getTranslation('chat.model_selector.no_models') : null" :is-selected="isSelected" :show-budget="endpoint === modelsPath" @select="selectModel">
		<template #trigger>
			<button
				type="button"
				:disabled="disabled"
				class="flex w-full items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
			>
				<ModelIcon
					:icon="selectedModel?.icon"
					:provider="selectedModel?.provider?.name"
					:model-id="selectedModel?.model_id"
					size="h-4 w-4"
					class="text-muted-foreground"
				/>
				<span class="flex-1 truncate text-left" :class="selectedModel || selectedLabel ? '' : 'text-muted-foreground'">{{ selectedModel?.display_name ?? selectedLabel ?? effectivePlaceholder }}</span>
				<ChevronDown class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
			</button>
		</template>

		<template #top>
			<button
				type="button"
				class="flex w-full cursor-pointer items-center gap-3 border-b border-border/50 px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
				@click="selectModel(null)"
			>
				<X class="h-4 w-4 shrink-0" aria-hidden="true" />
				<span>{{ effectivePlaceholder }}</span>
			</button>
		</template>

		<template v-if="matchingPresets.length > 0" #before-models>
			<p class="px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground">{{ presetsTitle ?? store.getTranslation('presets.picker.section') }}</p>
			<button
				v-for="preset in matchingPresets"
				:key="preset.id"
				type="button"
				class="flex w-full cursor-pointer items-center gap-3 border-b border-border/50 px-3 py-2 text-left transition-colors hover:bg-accent/50"
				data-testid="picker-preset"
				:data-preset-id="preset.id"
				@click="selectPreset(preset.id)"
			>
				<component :is="presetsIcon" class="h-5 w-5 shrink-0 text-primary" />
				<span class="text-sm font-medium">{{ preset.name }}</span>
			</button>
			<p class="px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground">{{ modelsTitle ?? store.getTranslation('presets.picker.models_section') }}</p>
		</template>
	</ModelPickerPopover>
</template>

<script setup lang="ts">
import type {Component} from 'vue';
import {ChevronDown, Wand2, X} from 'lucide-vue-next';
import ModelIcon from '~/components/ModelIcon.vue';
import ModelPickerPopover from '~/components/ModelPickerPopover.vue';
import {useModelPicker} from '~/composables/useModelPicker';
import {useMainStore} from '~/stores';
import type {ModelList, PaginatedResponse} from '~/types/chat';

const props = withDefaults(
	defineProps<{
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
	}>(),
	{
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
	},
);

const emit = defineEmits<{
	'update:modelValue': [value: string | null];
	selected: [model: ModelList | null];
	preset: [id: string];
}>();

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
					: ((await $customFetch<PaginatedResponse<ModelList>>(props.endpoint, {params: {query: value, size: '50'}})).items.find(item => modelValueFor(item) === value) ?? null);
			if (props.modelValue === value) selectedModel.value = model;
		} catch {
			if (props.modelValue === value) selectedModel.value = null;
		}
	},
	{immediate: true},
);

watch(isOpen, async open => {
	if (!open) return;
	await picker.init();
	if (props.modelValue) selectedModel.value = picker.models.find(isSelected) ?? selectedModel.value;
});

const matchingPresets = computed(() => props.presets.filter(preset => preset.name.toLowerCase().includes(picker.searchQuery.trim().toLowerCase())));

function selectPreset(id: string) {
	emit('preset', id);
	isOpen.value = false;
}

function selectModel(model: ModelList | null) {
	emit('update:modelValue', model ? modelValueFor(model) : null);
	isOpen.value = false;
}
</script>
