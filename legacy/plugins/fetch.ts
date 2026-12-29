import {guardFetch} from '~/utils/inflight';
import {useMainStore} from '~/stores';
import {useModelStore} from '~/stores/modelStore';
import {usePreferencesStore} from '~/stores/preferencesStore';
import {useBudgetStore} from '~/stores/budgetStore';
import {useDeveloperStore} from '~/stores/developerStore';
import {usePresetStore} from '~/stores/presetStore';
import {useKnowledgeStore} from '~/stores/knowledgeStore';
import {useMcpConnectionStore} from '~/stores/mcpConnectionStore';
import {useNoticeStore} from '~/stores/noticeStore';
import {useGuardStore} from '~/stores/guardStore';
import {useGatewayModelsStore} from '~/stores/gatewayModelsStore';
import {useImageStore} from '~/stores/imageStore';
import {fetchHooks} from '~/utils/fetchHooks';

export default defineNuxtPlugin(() => {
	const config = useRuntimeConfig();
	const cookie = import.meta.server ? useRequestHeaders(['cookie']).cookie : undefined;
	const rawFetch = $fetch.create({
		baseURL: import.meta.server ? config.baseURL : config.public.baseURL,
		credentials: 'include',
		headers: {cookie: cookie || ''},
	});
	if (import.meta.server) return {provide: {customFetch: rawFetch}};
	const hooks = fetchHooks({
		notices: () => (useNoticeStore().loadedAt = 0),
		models: () => useModelStore().invalidateModels(),
		images: () => (useImageStore().modelsLoaded = false),
		preferences: () => usePreferencesStore().invalidateTools(),
		mcp: () => (useMcpConnectionStore().stale = true),
		budgets: () => (useBudgetStore().myStatusStale = true),
		developer: () => useDeveloperStore().$patch({loaded: false, modelsLoaded: false}),
		gatewayModels: () => useGatewayModelsStore().$patch({stale: true, aliasesStale: true}),
		gateways: () => clearNuxtState('upstream-gateways'),
		presets: () => (usePresetStore().stale = true),
		scopes: () => (usePresetStore().scopes = null),
		guard: () => (useGuardStore().stale = true),
		knowledge: () => (useKnowledgeStore().stale = true),
	}, useMainStore);
	return {provide: {customFetch: guardFetch(rawFetch, hooks)}};
});
