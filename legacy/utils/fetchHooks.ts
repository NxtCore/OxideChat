type Cache = 'notices' | 'models' | 'images' | 'preferences' | 'mcp' | 'budgets' | 'developer' | 'gatewayModels' | 'gateways' | 'presets' | 'scopes' | 'guard' | 'knowledge';

export function fetchHooks(invalidate: Record<Cache, () => void>, mainStore: () => {bootState: string}) {
	const STALE_AFTER_WRITE: {path: RegExp; markStale: () => void}[] = [
		{path: /^\/api\/v1\/admin\/(notices|providers)(\/|$)/, markStale: invalidate.notices},
		{path: /^\/api\/v1\/admin\/(models|image-models|providers|teams|users|config)(\/|$)/, markStale: invalidate.models},
		{path: /^\/api\/v1\/admin\/(models|providers|teams|users|budgets)(\/|$)/, markStale: invalidate.images},
		{path: /^\/api\/v1\/(admin\/)?(tools|mcp-servers)(\/|$)/, markStale: invalidate.preferences},
		{path: /^\/api\/v1\/((admin\/)?mcp-servers|mcp-connections)(\/|$)/, markStale: invalidate.mcp},
		{path: /^\/api\/v1\/admin\/(budgets|teams|users)(\/|$)/, markStale: invalidate.budgets},
		{path: /^\/api\/v1\/admin\/(models|image-models|providers|teams|users|gateway|gateway-models)(\/|$)/, markStale: invalidate.developer},
		{path: /^\/api\/v1\/admin\/(gateway-models|models|providers)(\/|$)/, markStale: invalidate.gatewayModels},
		{path: /^\/api\/v1\/admin\/providers(\/|$)/, markStale: invalidate.gateways},
		{path: /^\/api\/v1\/(presets|admin\/(models|providers|teams|users|tools|presets))(\/|$)/, markStale: invalidate.presets},
		{path: /^\/api\/v1\/admin\/(teams|users)(\/|$)/, markStale: invalidate.scopes},
		{path: /^\/api\/v1\/admin\/(guard\/rules|teams|users)(\/|$)/, markStale: invalidate.guard},
		{path: /^(?!.*\/(search|test|inspect)$)\/api\/v1\/(knowledge-bases|admin\/(rag|teams|users|roles|models|providers))(\/|$)/, markStale: invalidate.knowledge},
	];

	function markStaleAfterWrite(request: string | {url: string}, method: string | undefined) {
		if (!method || method.toUpperCase() === 'GET') return;
		const path = new URL(typeof request === 'string' ? request : request.url, 'http://localhost').pathname;
		for (const rule of STALE_AFTER_WRITE) {
			if (rule.path.test(path)) rule.markStale();
		}
	}

	function failure(error: unknown) {
		const status = (error as {status?: number} | null)?.status;
		if (status !== undefined && status < 500) return;
		const store = mainStore();
		if (store.bootState === 'booting') store.bootState = 'server-starting';
	}

	return {success: markStaleAfterWrite, failure};
}
