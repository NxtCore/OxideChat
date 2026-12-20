<template>
	<SettingsPage :title="store.getTranslation('settings.tabs.models')" :description="store.getTranslation('settings.models.description')">
		<div class="mb-4 flex flex-wrap items-center gap-2">
			<ShadInput
				v-model="search"
				type="text"
				:aria-label="store.getTranslation('settings.models.search')"
				:placeholder="store.getTranslation('settings.models.search')"
				class="min-w-48 flex-1"
			/>
			<ShadSelect v-model="providerFilter">
				<ShadSelectTrigger class="w-44" data-testid="model-provider-filter" :aria-label="store.getTranslation('settings.models.provider')">
					<ShadSelectValue>{{ providerFilterLabel }}</ShadSelectValue>
				</ShadSelectTrigger>
				<ShadSelectContent>
					<ShadSelectItem value="all">{{ store.getTranslation('settings.models.all_providers') }}</ShadSelectItem>
					<ShadSelectItem v-for="provider in providers" :key="provider.id" :value="provider.id">{{ provider.name }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
			<ShadSelect v-model="statusFilter">
				<ShadSelectTrigger class="w-36" data-testid="model-status-filter" :aria-label="store.getTranslation('settings.models.status')">
					<ShadSelectValue>{{ statusFilterLabel }}</ShadSelectValue>
				</ShadSelectTrigger>
				<ShadSelectContent>
					<ShadSelectItem value="all">{{ store.getTranslation('settings.models.status_all') }}</ShadSelectItem>
					<ShadSelectItem value="enabled">{{ store.getTranslation('settings.models.active') }}</ShadSelectItem>
					<ShadSelectItem value="disabled">{{ store.getTranslation('settings.models.disabled') }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
			<ShadSelect v-model="typeFilter">
				<ShadSelectTrigger class="w-40" data-testid="model-type-filter" :aria-label="store.getTranslation('developer.models.type')">
					<ShadSelectValue>{{ typeFilterLabel }}</ShadSelectValue>
				</ShadSelectTrigger>
				<ShadSelectContent>
					<ShadSelectItem value="all">{{ store.getTranslation('developer.models.all_types') }}</ShadSelectItem>
					<ShadSelectItem v-for="type in MODEL_TYPES" :key="type" :value="type">{{ store.getTranslation(`developer.model_type.${type}`) }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
		</div>

		<div
			v-if="canEdit && !loading && paginatedModels.length > 0"
			class="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-4 py-2.5"
			data-testid="models-bulk-bar"
		>
			<div class="flex items-center gap-3">
				<ShadCheckbox
					:model-value="allPageSelected"
					:disabled="bulkUpdating"
					data-testid="models-select-all"
					:aria-label="store.getTranslation('settings.models.select_all')"
					@update:model-value="toggleSelectAllPage(Boolean($event))"
				/>
				<span class="text-sm text-muted-foreground">
					{{
						selectedIds.size > 0
							? store.getTranslation('settings.models.selected_count', {count: selectedIds.size})
							: store.getTranslation('settings.models.select_all')
					}}
				</span>
				<ShadButton v-if="selectedIds.size > 0" variant="ghost" size="sm" :disabled="bulkUpdating" data-testid="models-clear-selection" @click="clearSelection">
					{{ store.getTranslation('settings.models.clear_selection') }}
				</ShadButton>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				<template v-if="selectedIds.size > 0">
					<ShadButton variant="outline" size="sm" :disabled="bulkUpdating" data-testid="models-bulk-enable" @click="requestBulk('selected', true)">
						<Loader2 v-if="bulkUpdating" class="h-3.5 w-3.5 animate-spin" />
						{{ store.getTranslation('settings.models.bulk_enable') }}
					</ShadButton>
					<ShadButton variant="outline" size="sm" :disabled="bulkUpdating" data-testid="models-bulk-disable" @click="requestBulk('selected', false)">
						<Loader2 v-if="bulkUpdating" class="h-3.5 w-3.5 animate-spin" />
						{{ store.getTranslation('settings.models.bulk_disable') }}
					</ShadButton>
				</template>
				<template v-else>
					<ShadButton variant="outline" size="sm" :disabled="bulkUpdating" data-testid="models-bulk-enable-matching" @click="requestBulk('matching', true)">
						{{ store.getTranslation('settings.models.bulk_enable_matching') }}
					</ShadButton>
					<ShadButton variant="outline" size="sm" :disabled="bulkUpdating" data-testid="models-bulk-disable-matching" @click="requestBulk('matching', false)">
						{{ store.getTranslation('settings.models.bulk_disable_matching') }}
					</ShadButton>
				</template>
			</div>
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
			<div
				v-for="model in paginatedModels"
				:key="model.id"
				class="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 transition-all hover:border-primary/50 hover:bg-accent/10"
				:data-testid="`model-row-${model.id}`"
			>
				<ShadCheckbox
					v-if="canEdit"
					:model-value="selectedIds.has(model.id)"
					:disabled="bulkUpdating"
					:data-testid="`model-select-${model.id}`"
					:aria-label="model.display_name"
					@update:model-value="toggleSelect(model.id, Boolean($event))"
				/>
				<NuxtLink :to="`/settings/models/${model.id}`" class="flex min-w-0 flex-1 items-center gap-4">
					<div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted overflow-hidden">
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
							<span class="font-medium text-foreground truncate">{{ model.display_name }}</span>
							<span class="shrink-0 rounded-md border border-border px-1.5 py-0.5 text-xs text-muted-foreground" :data-testid="`model-type-${model.id}`">{{
								store.getTranslation(`developer.model_type.${model.type}`)
							}}</span>
							<template v-if="!canEdit">
								<span v-if="model.is_enabled" class="inline-flex items-center rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success">{{
									store.getTranslation('settings.models.active')
								}}</span>
								<span v-else class="inline-flex items-center rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">{{
									store.getTranslation('settings.models.disabled')
								}}</span>
							</template>
						</div>
						<div class="text-sm text-muted-foreground truncate">{{ model.provider.name }} &bull; {{ model.model_id }}</div>
					</div>
				</NuxtLink>
				<div class="flex shrink-0 items-center gap-3">
					<ShadSwitch
						v-if="canEdit"
						:model-value="model.is_enabled"
						:disabled="togglingIds.has(model.id) || bulkUpdating"
						:data-testid="`model-toggle-${model.id}`"
						:aria-label="model.display_name"
						@update:model-value="toggleModel(model, Boolean($event))"
					/>
					<NuxtLink :to="`/settings/models/${model.id}`" class="text-muted-foreground hover:text-foreground" :aria-label="model.display_name">
						<ChevronRight class="h-5 w-5" />
					</NuxtLink>
				</div>
			</div>
		</div>

		<AppPagination v-model="page" :has-more="hasMore" />

		<ShadDialog v-model:open="confirmOpen">
			<ShadDialogContent class="sm:max-w-md">
				<ShadDialogHeader>
					<ShadDialogTitle>
						{{
							pendingBulk?.enabled
								? store.getTranslation('settings.models.bulk_confirm_enable_title')
								: store.getTranslation('settings.models.bulk_confirm_disable_title')
						}}
					</ShadDialogTitle>
					<ShadDialogDescription>
						{{
							pendingBulk?.scope === 'matching'
								? store.getTranslation('settings.models.bulk_confirm_matching')
								: store.getTranslation('settings.models.bulk_confirm_selected', {count: selectedIds.size})
						}}
					</ShadDialogDescription>
				</ShadDialogHeader>
				<ShadDialogFooter>
					<ShadButton variant="outline" :disabled="bulkUpdating" @click="confirmOpen = false">
						{{ store.getTranslation('common.cancel') }}
					</ShadButton>
					<ShadButton :disabled="bulkUpdating" data-testid="models-bulk-confirm" @click="confirmBulk">
						<Loader2 v-if="bulkUpdating" class="h-4 w-4 animate-spin" />
						{{
							pendingBulk?.enabled
								? store.getTranslation('settings.models.bulk_enable')
								: store.getTranslation('settings.models.bulk_disable')
						}}
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.models', titleFallback: 'Models'});

import {Bot, ChevronRight, Loader2} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import {useIconsStore} from '@/stores/icons';
import {sanitizeSvg} from '~/utils/sanitizeSvg';
import type {ModelListAdmin} from '~/types/chat';
import type {BulkSetModelsEnabledRequest} from '~/types/generated/BulkSetModelsEnabledRequest';
import type {ProviderResponse} from '~/types/generated/ProviderResponse';
import {ADMIN_PROVIDERS_EDIT} from '~/types/generated/permissions';
import {MODEL_TYPES} from '~/types/generated/protocols';

const CONFIRM_THRESHOLD = 10;

const store = useMainStore();
const iconStore = useIconsStore();

const canEdit = computed(() => store.hasPermission(ADMIN_PROVIDERS_EDIT));

const hasMore = ref(false);
const models = ref<ModelListAdmin[]>([]);
const providers = ref<ProviderResponse[]>([]);
const loading = ref(true);
const search = ref('');
const page = ref(1);
const providerFilter = ref('all');
const statusFilter = ref('all');
const typeFilter = ref('all');
const size = ref(20);
const selectedIds = ref(new Set<string>());
const togglingIds = ref(new Set<string>());
const bulkUpdating = ref(false);
const confirmOpen = ref(false);
const pendingBulk = ref<{scope: 'selected' | 'matching'; enabled: boolean} | null>(null);
let debounceTimer: ReturnType<typeof setTimeout>;

onMounted(async () => {
	await Promise.all([loadProviders(), loadModels()]);
});

const query = ref('');
watch(search, newVal => {
	clearTimeout(debounceTimer);
	debounceTimer = setTimeout(() => {
		query.value = newVal;
		clearSelection();
		page.value = 1;
	}, 750);
});

watch([providerFilter, statusFilter, typeFilter], () => {
	clearSelection();
	if (page.value === 1) loadModels();
	else page.value = 1;
});

watch([query, page], () => loadModels());

async function loadProviders() {
	try {
		providers.value = ((await adminProviders()) as ProviderResponse[]) ?? [];
	} catch (e) {
		console.error('Failed to load providers:', e);
	}
}

let modelsRequest = 0;
async function loadModels() {
	const request = ++modelsRequest;
	loading.value = true;
	try {
		const params: Record<string, string> = {
			page: page.value.toString(),
			size: size.value.toString(),
			query: query.value,
		};
		if (providerFilter.value !== 'all') params.provider_id = providerFilter.value;
		if (statusFilter.value === 'enabled') params.is_enabled = 'true';
		else if (statusFilter.value === 'disabled') params.is_enabled = 'false';
		if (typeFilter.value !== 'all') params.kind = typeFilter.value;

		const res = await adminModels(params);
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

const providerFilterLabel = computed(() =>
	providerFilter.value === 'all'
		? store.getTranslation('settings.models.all_providers')
		: (providers.value.find(provider => provider.id === providerFilter.value)?.name ?? store.getTranslation('settings.models.all_providers')),
);
const statusFilterLabel = computed(() =>
	statusFilter.value === 'enabled'
		? store.getTranslation('settings.models.active')
		: statusFilter.value === 'disabled'
			? store.getTranslation('settings.models.disabled')
			: store.getTranslation('settings.models.status_all'),
);
const typeFilterLabel = computed(() =>
	typeFilter.value === 'all' ? store.getTranslation('developer.models.all_types') : store.getTranslation(`developer.model_type.${typeFilter.value}`),
);

const allPageSelected = computed(() => paginatedModels.value.length > 0 && paginatedModels.value.every(model => selectedIds.value.has(model.id)));

function toggleSelect(id: string, checked: boolean) {
	const next = new Set(selectedIds.value);
	if (checked) next.add(id);
	else next.delete(id);
	selectedIds.value = next;
}

function toggleSelectAllPage(checked: boolean) {
	const next = new Set(selectedIds.value);
	for (const model of paginatedModels.value) {
		if (checked) next.add(model.id);
		else next.delete(model.id);
	}
	selectedIds.value = next;
}

function clearSelection() {
	selectedIds.value = new Set();
}

async function toggleModel(model: ModelListAdmin, nextEnabled: boolean) {
	if (!canEdit.value || togglingIds.value.has(model.id) || bulkUpdating.value) return;
	const previous = model.is_enabled;
	const nextToggling = new Set(togglingIds.value);
	nextToggling.add(model.id);
	togglingIds.value = nextToggling;
	model.is_enabled = nextEnabled;
	try {
		await setAdminModelEnabled(model.id, nextEnabled);
	} catch (e: any) {
		model.is_enabled = previous;
		store.toast(store.getTranslation('settings.models.toggle_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		const done = new Set(togglingIds.value);
		done.delete(model.id);
		togglingIds.value = done;
	}
}

function requestBulk(scope: 'selected' | 'matching', enabled: boolean) {
	if (!canEdit.value || bulkUpdating.value) return;
	if (scope === 'matching' || selectedIds.value.size >= CONFIRM_THRESHOLD) {
		pendingBulk.value = {scope, enabled};
		confirmOpen.value = true;
		return;
	}
	void executeBulk(scope, enabled);
}

async function confirmBulk() {
	if (!pendingBulk.value) return;
	const {scope, enabled} = pendingBulk.value;
	confirmOpen.value = false;
	pendingBulk.value = null;
	await executeBulk(scope, enabled);
}

async function executeBulk(scope: 'selected' | 'matching', enabled: boolean) {
	bulkUpdating.value = true;
	try {
		const body: BulkSetModelsEnabledRequest =
			scope === 'selected'
				? {is_enabled: enabled, model_ids: Array.from(selectedIds.value), filter: null}
				: {
						is_enabled: enabled,
						model_ids: null,
						filter: {
							query: query.value.trim() || null,
							provider_id: providerFilter.value === 'all' ? null : providerFilter.value,
							is_enabled: statusFilter.value === 'all' ? null : statusFilter.value === 'enabled',
							kind: typeFilter.value === 'all' ? null : typeFilter.value,
						},
					};
		const result = await bulkSetAdminModelsEnabled(body);
		store.toast(store.getTranslation('settings.models.bulk_success', {count: result.updated}), {type: 'success'});
		clearSelection();
		await loadModels();
	} catch (e: any) {
		store.toast(store.getTranslation('settings.models.bulk_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		bulkUpdating.value = false;
	}
}
</script>
