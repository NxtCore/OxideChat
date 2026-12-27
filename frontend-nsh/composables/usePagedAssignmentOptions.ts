import {useNuxtApp} from '../lib/nuxt';
import {shallowRef, ref, watch} from '../lib/vue';
import type {Ref} from '../lib/vue';
import type {AssignmentContext} from '../../frontend/types/generated/AssignmentContext';
import type {ProviderTab} from '../../frontend/types/generated/ProviderTab';
import type {AssignmentKind, AssignmentTarget} from '../../frontend/types/assignments';
import type {AssignmentOptionsPage} from '../../frontend/types/generated/AssignmentOptionsPage';

type Search = {context: AssignmentContext; kind: AssignmentKind | null; q: string; provider_id?: string};

export function usePagedAssignmentOptions(search: Ref<Search | null>) {
	const {$customFetch} = useNuxtApp();
	const items = shallowRef<AssignmentTarget[]>([]);
	const kinds = shallowRef<AssignmentKind[]>([]);
	const providers = shallowRef<ProviderTab[] | null>(null);
	let activeContext: AssignmentContext | undefined;
	const total = ref(0);
	const loading = ref(false);
	const failed = ref(false);
	const hasMore = ref(false);
	let page = 0;

	async function loadMore() {
		const current = search.value;
		if (!current || loading.value || !hasMore.value) return;
		loading.value = true;
		failed.value = false;
		try {
			const {context, kind, q, provider_id} = current;
			const result = await $customFetch<AssignmentOptionsPage>('/api/v1/assignments/options', {
				query: {
					context,
					kind: kind ?? undefined,
					q,
					provider_id,
					page: page + 1,
					size: 50,
					include_provider_filters: kind === 'model' && providers.value === null ? true : undefined,
				},
			});
			if (current !== search.value) return;
			kinds.value = result.kinds;
			if (result.providers !== null) providers.value = result.providers;
			items.value = items.value.concat(result.items);
			total.value = result.total;
			hasMore.value = result.has_more;
			page++;
		} catch {
			if (current === search.value) failed.value = true;
		} finally {
			if (current === search.value) loading.value = false;
		}
	}

	watch(
		search,
		(current, previous, onCleanup) => {
			page = 0;
			if (current && activeContext !== current.context) {
				activeContext = current.context;
				kinds.value = [];
				providers.value = null;
			}
			items.value = [];
			total.value = 0;
			failed.value = false;
			loading.value = false;
			hasMore.value = !!current && (current.kind !== 'everyone' || !kinds.value.length);
			if (!current || !hasMore.value) return;
			if (previous && previous.q !== current.q) {
				loading.value = true;
				const timer = setTimeout(() => {
					loading.value = false;
					loadMore();
				}, 200);
				onCleanup(() => clearTimeout(timer));
			} else {
				loadMore();
			}
		},
		{immediate: true}
	);

	return {items, kinds, providers, total, loading, failed, hasMore, loadMore};
}
