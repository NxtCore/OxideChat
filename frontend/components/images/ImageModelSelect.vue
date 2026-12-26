<template>
	<ModelPickerPopover
		v-model:open="open"
		:picker="picker"
		:empty="picker.models.length ? null : store.getTranslation(able.length ? 'images.no_match' : 'images.no_models')"
		:is-selected="model => model.id === selected?.id"
		show-budget
		@select="select"
	>
		<template #trigger>
			<ShadButton variant="ghost" size="sm" class="min-w-0 max-w-56" data-testid="image-model" :aria-label="store.getTranslation('images.model')">
				<ModelIcon :icon="selected?.icon" :provider="selected?.provider?.name" :model-id="selected?.model_id" size="h-4 w-4" />
				<span class="truncate">{{ selected?.display_name ?? store.getTranslation('images.model') }}</span>
				<ChevronDown class="text-muted-foreground" />
			</ShadButton>
		</template>
		<template #model-actions="{model, active}">
			<RowTooltip :active="active" :text="store.getTranslation('chat.model_selector.toggle_favorite')">
				<button
					type="button"
					:aria-label="store.getTranslation('chat.model_selector.toggle_favorite')"
					:aria-pressed="model.is_favorite"
					class="inline-flex size-6 items-center justify-center rounded text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
					data-testid="image-model-favorite"
					@click="modelStore.toggleFavoriteModel(model.id)"
				>
					<Star class="h-4 w-4" :class="{'fill-primary stroke-primary': model.is_favorite}" aria-hidden="true" />
				</button>
			</RowTooltip>
		</template>
		<template #tabs="{tabClass}">
			<button
				type="button"
				:aria-label="store.getTranslation('images.favorites')"
				:title="store.getTranslation('images.favorites')"
				:aria-pressed="picker.selectedFilter === 'favorites'"
				class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
				:class="tabClass('favorites')"
				data-testid="image-model-favorites"
				@click="picker.selectFilter('favorites')"
			>
				<Star class="h-5 w-5" :class="{'fill-primary': picker.selectedFilter === 'favorites'}" aria-hidden="true" />
			</button>
		</template>
	</ModelPickerPopover>
</template>

<script setup lang="ts">
import {ChevronDown, Star} from 'lucide-vue-next';
import {toast} from 'vue-sonner';
import RowTooltip from '~/components/chat/RowTooltip.vue';
import ModelIcon from '~/components/ModelIcon.vue';
import ModelPickerPopover from '~/components/ModelPickerPopover.vue';
import {useBudgetStore} from '~/stores/budgetStore';
import {useModelStore} from '~/stores/modelStore';
import type {ModelList} from '~/types/chat';
import type {ImageAction, ImageModel, ImageOutput} from '~/types/images';

const props = defineProps<{selected?: ImageModel; action: ImageAction; output: ImageOutput; references?: number}>();
const emit = defineEmits<{select: [id: string]}>();

const PAGE_SIZE = 50;

const store = useMainStore();
const images = useImageStore();
const budgetStore = useBudgetStore();
const modelStore = useModelStore();

const open = ref(false);
const searchQuery = ref('');
const selectedFilter = ref('all');
const shown = ref(PAGE_SIZE);

/** The page holds every model, so the picker searches that list instead of asking the server. */
const able = computed(() => images.modelsFor(props.action, props.output, props.references));
const matches = computed(() => {
	const query = searchQuery.value.trim().toLowerCase();
	return able.value.filter(
		model =>
			(model.display_name.toLowerCase().includes(query) || model.model_id.toLowerCase().includes(query)) &&
			(selectedFilter.value === 'all' || (selectedFilter.value === 'favorites' ? model.is_favorite : model.provider.id === selectedFilter.value))
	);
});

const picker = reactive({
	models: computed(() => matches.value.slice(0, shown.value)),
	providers: computed(() => [...new Map(able.value.map(({provider}) => [provider.id, provider])).values()].sort((a, b) => a.name.localeCompare(b.name))),
	loading: false,
	loadingMore: false,
	searchQuery,
	selectedFilter,
	canLoadMore: computed(() => matches.value.length > shown.value),
	loadMore: () => (shown.value += PAGE_SIZE),
	onSearchInput: (value: string) => (searchQuery.value = value),
	selectFilter: (filter: string) => (selectedFilter.value = filter),
});

watch([searchQuery, selectedFilter], () => (shown.value = PAGE_SIZE));
watch(open, () => {
	searchQuery.value = '';
	selectedFilter.value = 'all';
});

function select(model: ModelList) {
	if (budgetStore.isModelBlocked(model)) {
		toast.warning(budgetStore.blockedReasonText);
		return;
	}
	emit('select', model.id);
	open.value = false;
}
</script>
