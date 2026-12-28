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

const STALE_AFTER_WRITE: {path: RegExp; markStale: () => void}[] = [
    {path: /^\/api\/v1\/admin\/(notices|providers)(\/|$)/, markStale: () => (useNoticeStore().loadedAt = 0)},
    {path: /^\/api\/v1\/admin\/(models|image-models|providers|teams|users|config)(\/|$)/, markStale: () => (useModelStore().stale = true)},
    {path: /^\/api\/v1\/admin\/(models|providers|teams|users|budgets)(\/|$)/, markStale: () => (useImageStore().modelsLoaded = false)},
    {path: /^\/api\/v1\/(admin\/)?(tools|mcp-servers)(\/|$)/, markStale: () => (usePreferencesStore().toolsStale = true)},
    {path: /^\/api\/v1\/((admin\/)?mcp-servers|mcp-connections)(\/|$)/, markStale: () => (useMcpConnectionStore().stale = true)},
    {path: /^\/api\/v1\/admin\/(budgets|teams|users)(\/|$)/, markStale: () => (useBudgetStore().myStatusStale = true)},
    {path: /^\/api\/v1\/admin\/(models|image-models|providers|teams|users|gateway|gateway-models)(\/|$)/, markStale: () => useDeveloperStore().$patch({loaded: false, modelsLoaded: false})},
    {path: /^\/api\/v1\/admin\/(gateway-models|models|providers)(\/|$)/, markStale: () => useGatewayModelsStore().$patch({stale: true, aliasesStale: true})},
    {path: /^\/api\/v1\/admin\/providers(\/|$)/, markStale: () => clearNuxtState('upstream-gateways')},
    {path: /^\/api\/v1\/(presets|admin\/(models|providers|teams|users|tools|presets))(\/|$)/, markStale: () => (usePresetStore().stale = true)},
    {path: /^\/api\/v1\/admin\/(teams|users)(\/|$)/, markStale: () => (usePresetStore().scopes = null)},
    {path: /^\/api\/v1\/admin\/(guard\/rules|teams|users)(\/|$)/, markStale: () => (useGuardStore().stale = true)},
    {path: /^(?!.*\/(search|test|inspect)$)\/api\/v1\/(knowledge-bases|admin\/(rag|teams|users|roles|models|providers))(\/|$)/, markStale: () => (useKnowledgeStore().stale = true)},
];

function markStaleAfterWrite(request: RequestInfo, method: string | undefined) {
    if (!method || method.toUpperCase() === 'GET') return;
    const path = new URL(typeof request === 'string' ? request : request.url, 'http://localhost').pathname;
    for (const rule of STALE_AFTER_WRITE) {
        if (rule.path.test(path)) rule.markStale();
    }
}

export default defineNuxtPlugin(() => {
    const config = useRuntimeConfig();
    const cookie = import.meta.server ? useRequestHeaders(['cookie']).cookie : undefined;

    const rawFetch = $fetch.create({
        baseURL: import.meta.server ? config.baseURL : config.public.baseURL,
        credentials: 'include',
        headers: {
            cookie: cookie || '',
        },
        onResponse({request, options, response}) {
            if (import.meta.client && response.ok) markStaleAfterWrite(request, options.method);
        },
        onResponseError({response}) {
            if (!import.meta.client) return;
            if (response.status >= 500) {
                const store = useMainStore();
                if (store.bootState === 'booting') {
                    store.bootState = 'server-starting';
                }
            }
        },
        onRequestError() {
            if (!import.meta.client) return;
            const store = useMainStore();
            if (store.bootState === 'booting') {
                store.bootState = 'server-starting';
            }
        },
    });

    const customFetch = import.meta.client ? guardFetch(rawFetch) : rawFetch;

    return {
        provide: {
            customFetch,
        },
    };
});
