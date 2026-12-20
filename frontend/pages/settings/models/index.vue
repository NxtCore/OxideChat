<template>
	<SettingsPage :title="store.getTranslation('settings.tabs.models')" :description="store.getTranslation('settings.models.description')">
		<div class="flex flex-row gap-2 mb-4">
			<ShadInput v-model="search" type="text" :aria-label="store.getTranslation('settings.models.search')" :placeholder="store.getTranslation('settings.models.search')" class="flex-1" />
			<ShadSelect v-model="typeFilter">
				<ShadSelectTrigger class="w-44" data-testid="model-type-filter" :aria-label="store.getTranslation('developer.models.type')"><ShadSelectValue /></ShadSelectTrigger>
				<ShadSelectContent>
					<ShadSelectItem value="all">{{ store.getTranslation('developer.models.all_types') }}</ShadSelectItem>
					<ShadSelectItem v-for="type in MODEL_TYPES" :key="type" :value="type">{{ store.getTranslation(`developer.model_type.${type}`) }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
		</div>

		<div v-if="loading" class="space-y-2">
			<div v-for="i in 8" :key="i" class="flex items-center gap-4 rounded-lg border border-border bg-card px-4 py-3">
				<ShadSkeleton class="h-10 w-10 rounded-md" />
				<div class="flex-1 space-y-2">
					<ShadSkeleton class="h-4 w-48" />
					<ShadSkeleton class="h-3 w-72" />
				</div>
			</div>
		</div>

		<div v-else-if="paginatedModels.length === 0" class="flex items-center justify-center py-12 text-muted-foreground">
			<div class="text-center">
				<Bot class="h-12 w-12 mx-auto mb-4 opacity-50" />
				<p>{{ store.getTranslation('settings.models.no_models') }}</p>
			</div>
		</div>

		<div v-else class="space-y-2">
			<NuxtLink
				v-for="model in paginatedModels"
				:key="model.id"
				:to="`/settings/models/${model.id}`"
				class="block rounded-lg border border-border bg-card px-4 py-3 transition-all hover:border-primary/50 hover:bg-accent/10"
			>
				<div class="flex items-center gap-4">
					<div class="flex h-10 w-10 items-center justify-center rounded-md bg-muted overflow-hidden">
						<img v-if="model.icon" :src="model.icon" alt="" class="h-6 w-6 object-cover rounded" />
						<div
							v-else-if="iconStore.getProviderIcon(model.provider.name, model.model_id)?.type === 'svg'"
							v-html="sanitizeSvg(iconStore.getProviderIcon(model.provider.name, model.model_id)?.icon ?? '')"
							aria-hidden="true"
							class="h-5 w-5 flex items-center justify-center [&>svg]:h-full [&>svg]:w-full text-muted-foreground"
						/>
						<img
							v-else-if="iconStore.getProviderIcon(model.provider.name, model.model_id)?.type === 'png'"
							:src="iconStore.getProviderIcon(model.provider.name, model.model_id)!.icon"
							alt=""
							class="h-5 w-5"
						/>
						<Bot v-else class="h-6 w-6 text-muted-foreground" aria-hidden="true" />
					</div>
					<div class="flex-1 min-w-0">
						<div class="flex items-center gap-2">
							<span class="font-medium text-foreground">{{ model.display_name }}</span>
							<span class="rounded-md border border-border px-1.5 py-0.5 text-xs text-muted-foreground" :data-testid="`model-type-${model.id}`">{{
								store.getTranslation(`developer.model_type.${model.type}`)
							}}</span>
							<span v-if="model.is_enabled" class="inline-flex items-center rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success">{{
								store.getTranslation('settings.models.active')
							}}</span>
							<span v-else class="inline-flex items-center rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">{{
								store.getTranslation('settings.models.disabled')
							}}</span>
						</div>
						<div class="text-sm text-muted-foreground truncate">{{ model.provider.name }} &bull; {{ model.model_id }}</div>
					</div>
					<ChevronRight class="h-5 w-5 text-muted-foreground" />
				</div>
			</NuxtLink>
		</div>

		<AppPagination v-model="page" :has-more="hasMore" />
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.models', titleFallback: 'Models'});

import {Bot, ChevronRight} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import {useIconsStore} from '@/stores/icons';
import {sanitizeSvg} from '~/utils/sanitizeSvg';
import {useNuxtApp} from '#app';
import type {ModelListAdmin} from '~/types/chat';
import {MODEL_TYPES} from '~/types/generated/protocols';


const store = useMainStore();
const iconStore = useIconsStore();

const hasMore = ref(false);
const models = ref<ModelListAdmin[]>([]);
const loading = ref(true);
const search = ref('');
const page = ref(1);
const typeFilter = ref('all');
const size = ref(20);
let debounceTimer: ReturnType<typeof setTimeout>;

onMounted(async () => {
	await loadModels();
});

const query = ref('');
watch(search, newVal => {
	clearTimeout(debounceTimer);
	debounceTimer = setTimeout(() => {
		query.value = newVal;
		page.value = 1;
	}, 750);
});

watch(typeFilter, () => {
	if (page.value === 1) loadModels();
	else page.value = 1;
});

watch([query, page], () => loadModels());

let modelsRequest = 0;
async function loadModels() {
	const request = ++modelsRequest;
	loading.value = true;
	try {
		const res = await adminModels({page: page.value.toString(), size: size.value.toString(), query: query.value, ...(typeFilter.value === 'all' ? {} : {kind: typeFilter.value})});
		if (request !== modelsRequest) return;
		if (res) {
			hasMore.value = res.has_more;
			models.value = res.items;
		}
	} catch (e) {
		console.error(e);
		store.toast(store.getTranslation('settings.models.load_error'), {type: 'error'});
	} finally {
		if (request === modelsRequest) loading.value = false;
	}
}

const paginatedModels = computed(() => models.value);
</script>
