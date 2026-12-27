import {useNuxtApp} from '../lib/nuxt';
import {modelsPath} from './api/models';
import {ref, computed} from '../lib/vue';
import type {Ref, UnwrapNestedRefs} from '../lib/vue';
import type {ModelList, PaginatedResponse, ProviderTab} from '../../frontend/types/chat';

export type ModelFilter = 'all' | 'favorites' | 'presets' | 'arenas' | string;

/** A picker's state as `ModelPickerPopover` takes it: `reactive(useModelPicker(...))`. */
export type ModelPickerState = UnwrapNestedRefs<ReturnType<typeof useModelPicker<ModelList>>>;

export function useModelPicker<T = ModelList>(options: {endpoint?: string; providerEndpoint?: string; params?: Record<string, string>} = {}) {
	const {$customFetch} = useNuxtApp();
	const endpoint = options.endpoint ?? modelsPath;
	const providerEndpoint = options.providerEndpoint ?? '/api/v1/providers';

	const models = ref([]) as Ref<T[]>;
	const providers = ref<ProviderTab[]>([]);
	const loading = ref(false);
	const loadingMore = ref(false);
	const searchQuery = ref('');
	const page = ref(1);
	const pageSize = 50;
	const hasMore = ref(false);
	const selectedFilter = ref<ModelFilter>('all');

	let debounceTimer: ReturnType<typeof setTimeout> | null = null;

	const canLoadMore = computed(() => hasMore.value && !loadingMore.value && !loading.value);

	function buildParams(p: number): Record<string, string> {
		const params: Record<string, string> = {
			...options.params,
			page: p.toString(),
			size: pageSize.toString(),
		};
		if (searchQuery.value.trim()) {
			params.query = searchQuery.value.trim();
		}
		if (selectedFilter.value === 'favorites') {
			params.is_favorite = 'true';
		} else if (selectedFilter.value !== 'all') {
			params.provider_id = selectedFilter.value;
		}
		return params;
	}

	async function loadProviders() {
		try {
			const res = await $customFetch<ProviderTab[]>(providerEndpoint);
			providers.value = res ?? [];
		} catch (e) {
			console.error('Failed to fetch model providers:', e);
		}
	}

	async function loadInitial() {
		page.value = 1;
		if (selectedFilter.value === 'presets' || selectedFilter.value === 'arenas') {
			models.value = [];
			hasMore.value = false;
			return;
		}
		loading.value = true;
		try {
			const res = await $customFetch<PaginatedResponse<T>>(endpoint, {params: buildParams(1)});
			if (res) {
				models.value = res.items ?? [];
				hasMore.value = res.has_more ?? false;
			}
		} catch (e) {
			console.error('Failed to fetch models:', e);
			models.value = [];
			hasMore.value = false;
		} finally {
			loading.value = false;
		}
	}

	async function loadMore() {
		if (!canLoadMore.value) return;
		loadingMore.value = true;
		const nextPage = page.value + 1;
		try {
			const res = await $customFetch<PaginatedResponse<T>>(endpoint, {params: buildParams(nextPage)});
			if (res) {
				models.value.push(...(res.items ?? []));
				hasMore.value = res.has_more ?? false;
				page.value = nextPage;
			}
		} catch (e) {
			console.error('Failed to load more models:', e);
		} finally {
			loadingMore.value = false;
		}
	}

	function onSearchInput(value: string) {
		searchQuery.value = value;
		if (debounceTimer) clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			loadInitial();
		}, 300);
	}

	function clearSearch(): boolean {
		if (debounceTimer) clearTimeout(debounceTimer);
		if (!searchQuery.value) return false;
		searchQuery.value = '';
		return true;
	}

	function selectFilter(filter: ModelFilter) {
		if (selectedFilter.value === filter) return;
		selectedFilter.value = filter;
		loadInitial();
	}

	async function init() {
		await Promise.all([loadProviders(), loadInitial()]);
	}

	return {
		models,
		providers,
		loading,
		loadingMore,
		searchQuery,
		hasMore,
		selectedFilter,
		canLoadMore,
		loadProviders,
		loadInitial,
		loadMore,
		onSearchInput,
		clearSearch,
		selectFilter,
		init,
	};
}
