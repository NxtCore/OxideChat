<template>
	<ModelPickerPopover v-model:open="isOpen" :picker="picker" :empty="emptyText" @select="selectModel">
		<template #trigger>
			<button
				type="button"
				data-testid="model-selector"
				:title="fullName"
				:aria-label="fullName"
				:class="cn('flex min-w-0 items-center gap-2 px-2 py-1 rounded-md hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', props.class)"
			>
				<Swords v-if="!selected?.icon && isArena(selected?.preset)" class="h-4 w-4 shrink-0 text-primary" data-testid="model-selector-arena" aria-hidden="true" />
				<Wand2 v-else-if="!selected?.icon && selected?.preset" class="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
				<ModelIcon v-else :icon="selected?.icon" :provider="selected?.provider.name" :model-id="selected?.model_id" size="h-4 w-4" :fallback="false" />
				<span class="min-w-0 truncate text-xs font-medium" data-testid="model-selector-label">{{ shortName }}</span>
				<ChevronDown class="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
			</button>
		</template>

		<template #empty>
			<div v-if="showZeroModelGuidance" class="flex flex-col items-center gap-2 p-6 text-center" data-testid="model-selector-empty-guidance">
				<p class="text-sm text-muted-foreground">
					{{ store.getTranslation(canEditProviders ? 'chat.model_selector.no_models_admin_hint' : 'chat.model_selector.no_models_user_hint') }}
				</p>
				<ShadButton v-if="canEditProviders" as-child size="sm" variant="outline" data-testid="model-selector-add-provider" @click="isOpen = false">
					<NuxtLink to="/settings/providers/new">
						{{ store.getTranslation('chat.empty_state.add_provider_cta') }}
					</NuxtLink>
				</ShadButton>
			</div>
			<div v-else-if="emptyText" class="p-4 text-center text-sm text-muted-foreground">{{ emptyText }}</div>
		</template>

		<template #before-models="{activeRow, setActiveRow}">
							<template v-for="(section, sectionIndex) in presetSections" :key="section.key">
								<p v-if="showSectionHeaders" class="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">
									{{ store.getTranslation(section.label) }}
								</p>
								<div
									v-for="preset in section.items"
									:key="preset.id"
									:data-testid="isArena(preset) ? 'picker-arena' : 'picker-preset'"
									:data-preset-key="preset.key"
									class="flex items-start gap-2 px-3 py-2 transition-colors border-b border-border/50"
									:class="isPresetBlocked(preset) ? 'opacity-50 cursor-not-allowed' : 'hover:bg-accent/50'"
									@pointerenter="setActiveRow(preset.key)"
									@focusin="setActiveRow(preset.key)"
								>
									<button
										type="button"
										class="flex min-w-0 flex-1 items-start gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
										:class="isPresetBlocked(preset) ? 'cursor-not-allowed' : 'cursor-pointer'"
										:aria-disabled="isPresetBlocked(preset) || undefined"
										@click="selectPreset(preset)"
									>
										<img v-if="preset.icon" :src="preset.icon" class="h-5 w-5 mt-0.5 rounded-md bg-muted object-cover" alt="" />
										<Swords v-else-if="isArena(preset)" class="h-5 w-5 mt-0.5 text-primary" aria-hidden="true" />
										<Wand2 v-else class="h-5 w-5 mt-0.5 text-primary" aria-hidden="true" />
										<div class="flex-1 min-w-0">
											<div class="flex items-center gap-2 flex-wrap">
												<span class="font-medium text-sm">{{ preset.name }}</span>
												<span class="px-1.5 py-0.5 text-xs rounded bg-primary/10 text-primary">
													{{ presetScopeLabel(preset, store.getTranslation) }}
												</span>
												<span v-if="hasLevels(preset) && !isArena(preset)" class="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground" data-testid="picker-preset-levels-badge">
													<Gauge class="h-3 w-3" aria-hidden="true" />
													{{ store.getTranslation('presets.picker.levels', {count: String(preset.levels.length)}) }}
												</span>
											</div>
											<p class="text-xs text-muted-foreground mt-0.5 truncate">
												{{ presetSubtitle(preset) }}
											</p>
											<p v-if="presetProblem(preset)" class="text-xs text-destructive mt-1">
												{{ presetProblem(preset) }}
											</p>
										</div>
									</button>
									<div class="flex shrink-0 items-center gap-1 ml-1">
										<RowTooltip v-if="preset.system_prompt" :active="activeRow === preset.key" :text="store.getTranslation('presets.menu.view_instructions')">
											<button
												type="button"
												:aria-label="store.getTranslation('presets.menu.view_instructions')"
												class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
												data-testid="picker-preset-instructions"
												@click="showInstructions(preset)"
											>
												<ScrollText class="h-4 w-4" aria-hidden="true" />
											</button>
										</RowTooltip>
										<RowTooltip v-if="preset.can_edit" :active="activeRow === preset.key" :text="store.getTranslation('presets.menu.edit')">
											<button
												type="button"
												:aria-label="store.getTranslation('presets.menu.edit')"
												class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
												data-testid="picker-preset-edit"
												@click="editPreset(preset)"
											>
												<Pencil class="h-4 w-4" aria-hidden="true" />
											</button>
										</RowTooltip>
										<RowTooltip :active="activeRow === preset.key" :text="store.getTranslation('chat.model_selector.toggle_default')">
											<button
												type="button"
												:aria-label="store.getTranslation('chat.model_selector.toggle_default')"
												:aria-pressed="isDefaultKey(preset.key)"
												class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
												@click="toggleDefaultKey(preset.key)"
											>
												<Bookmark class="h-4 w-4" :class="isDefaultKey(preset.key) ? 'fill-primary stroke-primary' : ''" aria-hidden="true" />
											</button>
										</RowTooltip>
										<RowTooltip :active="activeRow === preset.key" :text="store.getTranslation('chat.model_selector.toggle_favorite')">
											<button
												type="button"
												:aria-label="store.getTranslation('chat.model_selector.toggle_favorite')"
												:aria-pressed="isFavoriteKey(preset.key)"
												class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
												@click="togglePresetFavorite(preset.key)"
											>
												<Star class="h-4 w-4" :class="isFavoriteKey(preset.key) ? 'fill-primary stroke-primary' : ''" aria-hidden="true" />
											</button>
										</RowTooltip>
									</div>
								</div>
								<p v-if="showSectionHeaders && picker.models.length > 0 && sectionIndex === presetSections.length - 1" class="px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground">
									{{ store.getTranslation('presets.picker.models_section') }}
								</p>
							</template>
		</template>

		<template #model-actions="{model, active}">
										<ChonkCat v-if="active && easterEggs.enabled.value && chonkOf(model)" :kind="chonkOf(model)!" :display="chonkOf(model) === 'nano'" class="chonk-peek h-5" />
										<div v-if="model.capabilities.length > 0" class="flex items-center p-0.5 gap-0.5 rounded-4xl bg-muted">
											<RowTooltip v-if="model.capabilities.includes('TOOLS')" :active="active" :text="store.getTranslation('chat.model_selector.tool_calling')">
												<button
													type="button"
													:aria-label="store.getTranslation('chat.model_selector.tool_calling')"
													class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
												>
													<Wrench class="h-4 w-4" aria-hidden="true" />
												</button>
											</RowTooltip>
											<RowTooltip v-if="modelStore.hasReasoningCapability(model)" :active="active" :text="store.getTranslation('chat.model_selector.reasoning_capable')">
												<button
													type="button"
													:aria-label="store.getTranslation('chat.model_selector.reasoning_capable')"
													class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
												>
													<Sparkles class="h-4 w-4" aria-hidden="true" />
												</button>
											</RowTooltip>
											<RowTooltip v-if="modelStore.hasVisionCapability(model)" :active="active" :text="store.getTranslation('chat.model_selector.vision_capable')">
												<button
													type="button"
													:aria-label="store.getTranslation('chat.model_selector.vision_capable')"
													class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
												>
													<Eye class="h-4 w-4" aria-hidden="true" />
												</button>
											</RowTooltip>
										</div>
										<RowTooltip :active="active" :text="store.getTranslation('chat.model_selector.toggle_default')">
											<button
												type="button"
												:aria-label="store.getTranslation('chat.model_selector.toggle_default')"
												:aria-pressed="isDefaultModel(model)"
												class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
												@click="toggleDefault(model)"
											>
												<Bookmark v-if="isDefaultModel(model)" class="h-4 w-4 fill-primary stroke-primary" aria-hidden="true" />
												<Bookmark v-else class="h-4 w-4" aria-hidden="true" />
											</button>
										</RowTooltip>
										<RowTooltip :active="active" :text="store.getTranslation('chat.model_selector.toggle_favorite')">
											<button
												type="button"
												:aria-label="store.getTranslation('chat.model_selector.toggle_favorite')"
												:aria-pressed="modelStore.isFavoriteModel(model)"
												class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
												@click="toggleFavorite(model)"
											>
												<Star v-if="modelStore.isFavoriteModel(model)" class="h-4 w-4 fill-primary stroke-primary" aria-hidden="true" />
												<Star v-else class="h-4 w-4" aria-hidden="true" />
											</button>
										</RowTooltip>
		</template>

		<template #tabs="{tabClass}">
						<button
							type="button"
							aria-label="Favorites"
							:aria-pressed="picker.selectedFilter === 'favorites'"
							class="shrink-0 w-10 h-10 flex items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
							:class="tabClass('favorites')"
							@click="picker.selectFilter('favorites')"
						>
							<Star class="h-5 w-5" :class="picker.selectedFilter === 'favorites' ? 'fill-primary' : ''" aria-hidden="true" />
						</button>
						<button
							type="button"
							data-testid="picker-presets-tab"
							:aria-label="store.getTranslation('presets.picker.tab')"
							:aria-pressed="picker.selectedFilter === 'presets'"
							class="shrink-0 w-10 h-10 flex items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
							:class="tabClass('presets')"
							:title="store.getTranslation('presets.picker.tab')"
							@click="picker.selectFilter('presets')"
						>
							<Wand2 class="h-5 w-5" aria-hidden="true" />
						</button>
						<button
							v-if="arenaCount > 0"
							type="button"
							data-testid="picker-arenas-tab"
							:aria-label="store.getTranslation('presets.arena.picker_section')"
							:aria-pressed="picker.selectedFilter === 'arenas'"
							class="shrink-0 w-10 h-10 flex items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
							:class="tabClass('arenas')"
							:title="store.getTranslation('presets.arena.picker_section')"
							@click="picker.selectFilter('arenas')"
						>
							<Swords class="h-5 w-5" aria-hidden="true" />
						</button>
		</template>

		<template #footer-end>
						<button
							v-if="canCreatePresets"
							type="button"
							data-testid="picker-save-preset"
							class="shrink-0 inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
							:title="store.getTranslation('presets.picker.save_hint')"
							@click="savePreset"
						>
							<BookmarkPlus class="h-3.5 w-3.5" />
							{{ store.getTranslation('presets.menu.save_as') }}
						</button>
		</template>
	</ModelPickerPopover>

	<ShadDialog :open="!!instructionsPreset" @update:open="open => !open && (instructionsPreset = null)">
		<ShadDialogContent class="max-w-2xl">
			<ShadDialogHeader>
				<ShadDialogTitle>{{ store.getTranslation('presets.menu.instructions_title', {preset: instructionsPreset?.name ?? ''}) }}</ShadDialogTitle>
				<ShadDialogDescription>{{ store.getTranslation('presets.menu.instructions_description') }}</ShadDialogDescription>
			</ShadDialogHeader>
			<pre class="max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted p-3 font-mono text-xs text-foreground" data-testid="preset-instructions">{{ instructionsPreset?.system_prompt }}</pre>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {Star, Bookmark, BookmarkPlus, ChevronDown, Wrench, Sparkles, Eye, Pencil, ScrollText, Wand2, Gauge, Swords} from 'lucide-vue-next';
import ModelIcon from '~/components/ModelIcon.vue';
import ChonkCat from './ChonkCat.vue';
import ModelPickerPopover from '~/components/ModelPickerPopover.vue';
import type {ModelList, UpdatePreferencesRequest} from '~/types/chat';
import type {PresetResponse} from '~/types/presets';
import {usePresetStore} from '~/stores/presetStore';
import {useChatStore} from '~/stores/chatStore';
import {useModelStore} from '~/stores/modelStore';
import {usePreferencesStore} from '~/stores/preferencesStore';
import {useBudgetStore} from '~/stores/budgetStore';
import {useMainStore} from '~/stores';
import {ADMIN_PROVIDERS_EDIT} from '~/types/generated/permissions';
import {useModelPicker} from '~/composables/useModelPicker';
import {cn} from '~/lib/utils';
import RowTooltip from './RowTooltip.vue';

const props = defineProps<{
	class?: string;
}>();

const chatStore = useChatStore();
const modelStore = useModelStore();
const presetStore = usePresetStore();
const preferencesStore = usePreferencesStore();
const budgetStore = useBudgetStore();
const store = useMainStore();
const easterEggs = useEasterEggs();
const canEditProviders = computed(() => store.hasPermission(ADMIN_PROVIDERS_EDIT));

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
watch(() => modelStore.models, () => (pickerLoaded = false));

watch(isOpen, async (open) => {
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
	].filter(section => section.items.length > 0),
);
const arenaCount = computed(() => presetStore.presets.filter(isArena).length);
const presetOnlyFilter = computed(() => picker.selectedFilter === 'presets' || picker.selectedFilter === 'arenas');
const emptyText = computed(() => {
	if (picker.selectedFilter === 'presets' && visiblePresets.value.length === 0) return store.getTranslation('presets.picker.empty');
	if (!presetOnlyFilter.value && picker.models.length === 0 && presetSections.value.length === 0) return store.getTranslation('chat.model_selector.no_models');
	return null;
});
const showZeroModelGuidance = computed(
	() =>
		!modelStore.modelsLoading &&
		!presetOnlyFilter.value &&
		picker.selectedFilter === 'all' &&
		!picker.searchQuery.trim() &&
		picker.models.length === 0 &&
		presetSections.value.length === 0,
);

const showSectionHeaders = computed(() => !presetOnlyFilter.value);

function isPresetBlocked(preset: PresetResponse): boolean {
	return !!presetProblem(preset);
}

function presetProblem(preset: PresetResponse): string | null {
	if (preset.unavailable) return store.getTranslation(`presets.unavailable.${preset.unavailable}`);
	const blocked = isArena(preset)
		? preset.levels.some(level => level.unavailable || level.model?.budget_blocked)
		: hasLevels(preset) ? preset.levels.every(level => level.unavailable || level.model?.budget_blocked) : !!preset.base_model?.budget_blocked;
	if (blocked) return budgetStore.blockedReasonText;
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
	const model = presetAsModel(preset, current?.preset?.id === preset.id ? current.level?.key : null);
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
	if (model.budget_blocked) {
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
				console.error('Failed to check provider availability for default model:', e);
			}
			if (checkedAvailability && !available) {
				update.default_provider_slug = null;
			}
		}
	}

	await preferencesStore.updatePreferences(update);
}

</script>
