<template>
	<Popover v-model:open="open">
		<PopoverTrigger as-child>
			<slot name="trigger" />
		</PopoverTrigger>
		<PopoverContent class="w-130 max-w-[calc(100vw-1rem)] overflow-hidden p-0" align="start" :side-offset="8">
			<div class="flex h-100 flex-col overflow-hidden">
				<div class="border-b border-border p-2">
					<div class="relative">
						<Search class="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
						<ShadInput
							:model-value="picker.searchQuery"
							type="text"
							:aria-label="store.getTranslation('chat.model_selector.search_models')"
							:placeholder="store.getTranslation('chat.model_selector.search_models')"
							class="h-8 pl-8 text-sm"
							@update:model-value="picker.onSearchInput(String($event))"
						/>
					</div>
				</div>

				<div ref="scrollContainer" class="flex-1 overflow-y-auto">
					<slot name="top" />
					<div v-if="picker.loading" class="flex items-center justify-center py-8 text-muted-foreground">
						<Loader2 class="h-5 w-5 animate-spin" aria-hidden="true" />
					</div>
					<template v-else>
						<slot name="before-models" :active-row="activeRow" :set-active-row="setActiveRow" />
						<div v-if="showDefaultZeroModelGuidance" class="flex flex-col items-center gap-2 p-6 text-center" data-testid="model-picker-empty-guidance">
							<p class="text-sm text-muted-foreground">
								{{ store.getTranslation(canEditProviders ? 'chat.model_selector.no_models_admin_hint' : 'chat.model_selector.no_models_user_hint') }}
							</p>
							<ShadButton v-if="canEditProviders" as-child size="sm" variant="outline" @click="open = false">
								<NuxtLink to="/settings/providers/new">
									{{ store.getTranslation('chat.empty_state.add_provider_cta') }}
								</NuxtLink>
							</ShadButton>
						</div>
						<div v-else-if="empty" class="p-4 text-center text-sm text-muted-foreground">{{ empty }}</div>
						<div
							v-for="model in picker.models"
							:key="model.id"
							data-testid="picker-model"
							class="flex items-start gap-2 border-b border-border/50 px-3 py-2 transition-colors last:border-0"
							:class="[isBlocked(model) ? 'cursor-not-allowed opacity-50' : 'hover:bg-accent/50', isSelected?.(model) ? 'bg-accent/30' : '']"
							@pointerenter="activeRow = model.id"
							@focusin="activeRow = model.id"
						>
							<button
								type="button"
								class="flex min-w-0 flex-1 items-start gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								:class="isBlocked(model) ? 'cursor-not-allowed' : 'cursor-pointer'"
								:aria-disabled="isBlocked(model) || undefined"
								@click="emit('select', model)"
							>
								<ModelIcon :icon="model.icon" :provider="model.provider?.name" :model-id="model.model_id" class="mt-0.5 text-muted-foreground" />
								<div class="min-w-0 flex-1">
									<div class="flex flex-wrap items-center gap-2">
										<span class="text-sm font-medium">{{ model.display_name }}</span>
										<span v-if="model.context_length" class="rounded bg-accent px-1.5 py-0.5 text-xs text-accent-foreground">{{ Math.round(model.context_length / 1000) }}k</span>
									</div>
									<p class="mt-0.5 truncate text-xs text-muted-foreground">{{ model.model_id }}</p>
									<p v-if="isBlocked(model)" class="mt-1 text-xs text-destructive" data-testid="picker-model-budget-blocked">{{ budgetStore.blockedReasonText }}</p>
								</div>
								<Check v-if="isSelected?.(model)" class="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
							</button>
							<div v-if="$slots['model-actions']" class="ml-1 flex shrink-0 items-center gap-1">
								<slot name="model-actions" :model="model" :active="activeRow === model.id" />
							</div>
						</div>
						<div ref="sentinel" class="flex h-1 items-center justify-center py-2">
							<Loader2 v-if="picker.loadingMore" class="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />
						</div>
					</template>
				</div>

				<div class="flex items-center gap-2 overflow-x-auto border-t border-border p-2">
					<button
						type="button"
						:aria-label="store.getTranslation('chat.model_selector.all_models')"
						:aria-pressed="picker.selectedFilter === 'all'"
						class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						:class="tabClass('all')"
						@click="picker.selectFilter('all')"
					>
						<Bot class="h-5 w-5" aria-hidden="true" />
					</button>
					<slot name="tabs" :tab-class="tabClass" />
					<div class="h-6 w-px shrink-0 bg-border" />
					<button
						v-for="provider in picker.providers"
						:key="provider.id"
						type="button"
						:aria-label="provider.name"
						:aria-pressed="picker.selectedFilter === provider.id"
						class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						:class="tabClass(provider.id)"
						:title="provider.name"
						@click="picker.selectFilter(provider.id)"
					>
						<ModelIcon :provider="provider.name" />
					</button>
					<div class="flex-1" />
					<slot name="footer-end" />
				</div>
			</div>
		</PopoverContent>
	</Popover>
</template>

<script setup lang="ts">
import {Bot, Check, Loader2, Search} from 'lucide-vue-next';
import ModelIcon from '~/components/ModelIcon.vue';
import {Popover, PopoverContent, PopoverTrigger} from '~/components/ui/popover';
import type {ModelPickerState} from '~/composables/useModelPicker';
import {useMainStore} from '~/stores';
import {useBudgetStore} from '~/stores/budgetStore';
import {useModelStore} from '~/stores/modelStore';
import {ADMIN_PROVIDERS_EDIT} from '~/types/generated/permissions';
import type {ModelList} from '~/types/chat';

const props = defineProps<{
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
}>();
const emit = defineEmits<{select: [model: ModelList]}>();
const open = defineModel<boolean>('open', {default: false});

const store = useMainStore();
const budgetStore = useBudgetStore();
const modelStore = useModelStore();
const canEditProviders = computed(() => store.hasPermission(ADMIN_PROVIDERS_EDIT));
const showDefaultZeroModelGuidance = computed(
	() => props.picker.selectedFilter === 'all' && !props.picker.searchQuery.trim() && props.picker.models.length === 0 && modelStore.noModels,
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
	{flush: 'post'},
);
onUnmounted(teardownObserver);
</script>
