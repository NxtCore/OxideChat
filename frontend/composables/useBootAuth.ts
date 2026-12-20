import {useMainStore} from '~/stores';

let inflightBase: Promise<void> | null = null;
let inflightMe: Promise<void> | null = null;

function preferredInitialLocale(store: ReturnType<typeof useMainStore>): 'en' | 'de' {
	const existing = store.preferences?.language ?? store.base?.language;
	if (existing === 'de') return 'de';
	if (existing === 'en') return 'en';
	if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('de')) return 'de';
	return 'en';
}

export function useBootAuth() {
	const store = useMainStore();
	const router = useRouter();
	const route = useRoute();

	async function checkAuth(): Promise<{authenticated: boolean}> {
		try {
			const tasks: Promise<unknown>[] = [];

			if (store.bootState !== 'online') {
				if (!inflightBase) {
					inflightBase = store.getBaseData().finally(() => {
						inflightBase = null;
					});
				}
				tasks.push(inflightBase);
			}

			let meFailedUnreachable = false;
			if (!store.auth.user && !store.auth.isAuthenticated) {
				if (!inflightMe) {
					inflightMe = store
						.getMe()
						.catch(err => {
							if (isServerUnreachable(err)) {
								meFailedUnreachable = true;
								return;
							}
							throw err;
						})
						.finally(() => {
							inflightMe = null;
						});
				}
				tasks.push(inflightMe);
			}

			const initialLocale = preferredInitialLocale(store);
			tasks.push(store.ensureI18n(initialLocale));

			await Promise.all(tasks);

			// If getMe hit a transient startup failure while getBaseData recovered, retry getMe now that the server is online.
			if (meFailedUnreachable && store.bootState === 'online' && !store.auth.user && !store.auth.isAuthenticated) {
				await store.getMe();
			}

			// Ensure the resolved user/instance language bundle is loaded and matches the catalog version.
			const resolvedLocale = store.base?.language ?? initialLocale;
			const expectedVersion = store.base?.i18n_version ?? '';
			if (
				resolvedLocale !== initialLocale ||
				!store.i18n[resolvedLocale] ||
				(expectedVersion && store.i18nVersions[resolvedLocale] !== expectedVersion)
			) {
				await store.ensureI18n(resolvedLocale);
			}

			if (store.base?.needs_setup) {
				if (route.path !== '/auth/setup') {
					await router.push('/auth/setup');
				}
				return {authenticated: false};
			}

			if (route.path === '/auth/setup') {
				await router.push('/auth/login');
				return {authenticated: false};
			}

			const isAuthPage = route.path.startsWith('/auth');
			const isSharePage = route.path.startsWith('/share/');

			if (store.auth.isAuthenticated && isAuthPage) {
				await router.push('/');
				return {authenticated: false};
			}

			if (!store.auth.isAuthenticated && !isAuthPage && !isSharePage) {
				await router.push('/auth/login');
				return {authenticated: false};
			}

			if (!store.auth.isAuthenticated && (isAuthPage || isSharePage)) {
				return {authenticated: false};
			}

			return {authenticated: true};
		} catch (error) {
			console.error('Auth check error:', error);
			if (isServerUnreachable(error)) {
				return {authenticated: false};
			}
			const isAuthPage = route.path.startsWith('/auth');
			const isSharePage = route.path.startsWith('/share/');
			if (!isAuthPage && !isSharePage) {
				await router.push('/auth/login');
			}
			return {authenticated: false};
		}
	}

	return {checkAuth};
}
