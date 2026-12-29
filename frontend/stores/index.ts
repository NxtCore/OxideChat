import {clearPendingHighlights} from '../utils/shikiLoader';
import {native, navigator, clearSessionCredentials, flushSessionStorage} from '../lib/browser';
import {fileUrl} from '../composables/api/files';
import {useNuxtApp, clearNuxtState} from '../lib/nuxt';
import {clearCodeHighlightCache} from '../../legacy/utils/highlightCache';
import {isServerUnreachable} from '../../legacy/utils/error';
import {checkHealth} from '../composables/api/app';
import {useChatStore, clearChatStoreCaches} from './chatStore';
import {clearInflight, sessionEpoch} from '../../legacy/utils/inflight';
import {clearImageCache} from '../lib/image-cache';
import {clearAllChatDrafts} from '../../legacy/utils/chatDraft';
import {useDeveloperStore} from './developerStore';
import {useGatewayModelsStore} from './gatewayModelsStore';
import {useGatewayAdminStore} from './gatewayAdminStore';
import {usePreferencesStore} from './preferencesStore';
import {useBudgetStore, clearBudgetStoreCaches} from './budgetStore';
import {useModelStore, clearModelStoreCaches} from './modelStore';
import {useKnowledgeStore} from './knowledgeStore';
import {useImageStore} from './imageStore';
import {useNoticeStore} from './noticeStore';
import {usePresetStore} from './presetStore';
import {useWorkspaceStore} from './workspaceStore';
import {useGuardStore} from './guardStore';
import {useMcpConnectionStore} from './mcpConnectionStore';
import {useProviderBillingStore} from './providerBillingStore';
import {defineStore} from '../lib/pinia';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import dayjs from 'dayjs';
import 'dayjs/locale/de';
import type {Base, Role, UserPreferences, UserResponse as User} from '../../legacy/types/chat';
import type {AuthResponse} from '../../legacy/types/generated/AuthResponse';
import {useThemeStore} from './theme';
import type {RoleResponse} from '../../legacy/types/generated/RoleResponse';

dayjs.extend(localizedFormat);

// Module-level signal for the retry loop — set by retryBoot(), read by _pollUntilHealthy()
let _retryNow = false;
const inflightI18n = new Map<string, Promise<void>>();

type BootState = 'idle' | 'booting' | 'server-starting' | 'online';

interface BreadcrumbType {
	to: object;
	name: string;
	icon?: string;
	current?: boolean;
}

interface AuthState {
	user: User | null;
	isAuthenticated: boolean;
	loading: boolean;
}

export const useMainStore = defineStore('main', {
	state: (): {
		breadcrumbs: BreadcrumbType[];
		base: Base | null;
		i18n: Record<string, Record<string, any>>;
		i18nVersions: Record<string, string>;
		i18nFailed: Record<string, boolean>;
		bootState: BootState;
		retryCount: number;
		lastBootError: string | null;
		settingsReturnPath: string;
		preferences: UserPreferences | null;
		auth: AuthState;
		lastUserId: string | null;
	} => {
		return {
			breadcrumbs: [],
			base: null,
			i18n: {},
			i18nVersions: {},
			i18nFailed: {},
			bootState: 'idle',
			retryCount: 0,
			lastBootError: null,
			settingsReturnPath: '/',
			preferences: null,
			lastUserId: null,
			auth: {
				user: null,
				isAuthenticated: false,
				loading: true,
			},
		};
	},
	getters: {
		initialized(): boolean {
			return this.bootState === 'online';
		},
		i18nReady(): boolean {
			if (!this.base) {
				return Object.keys(this.i18n).length > 0 || Object.keys(this.i18nFailed).length > 0;
			}
			const lang = this.base.language === 'de' ? 'de' : 'en';
			return Boolean(this.i18n[lang] || this.i18nFailed[lang]);
		},
		roles(): Role[] {
			return this.base?.roles ?? [];
		},
		isAdmin(): boolean {
			return this.auth.user?.roles?.includes('admin') ?? false;
		},
		appName(): string {
			return this.base?.instance.name || 'OxideChat';
		},
		appIcon(): string {
			const id = this.base?.instance.icon_id;
			return id ? fileUrl(id) : '/light_transparent.svg';
		},
	},
	actions: {
		hasPermission(permission: string): boolean {
			const userPerms = this.auth.user?.permissions ?? [];
			if (userPerms.includes(permission)) return true;
			const parts = permission.split('.');
			for (let i = 1; i < parts.length; i++) {
				const wildcard = parts.slice(0, i).join('.') + '.*';
				if (userPerms.includes(wildcard)) return true;
			}
			return false;
		},
		getTranslation(name: string, args: {[key: string]: any} = {}, language?: string): string {
			const lang = language ?? this.base?.language ?? 'en';
			let currentTranslation: any = this.i18n[lang];

			for (const translationKey of name.split('.')) {
				const field = currentTranslation?.[translationKey];
				if (field !== undefined) {
					if (typeof field === 'string') {
						return field.replace(/{(\w+)}/g, (match, key) => args[key] ?? match);
					}
					if (typeof field === 'object' && field !== null) {
						currentTranslation = field;
					}
				} else {
					return name;
				}
			}
			return name;
		},
		async ensureI18n(language?: string) {
			const lang = language === 'de' ? 'de' : 'en';
			const expectedVersion = this.base?.i18n_version ?? '';
			if (this.i18n[lang] && (!expectedVersion || this.i18nVersions[lang] === expectedVersion)) {
				return;
			}
			const epoch = sessionEpoch();
			const requestKey = `${lang}:${expectedVersion}`;
			const existing = inflightI18n.get(requestKey);
			if (existing) return existing;

			const task = (async () => {
				try {
					delete this.i18nFailed[lang];
					const {$customFetch} = useNuxtApp();
					let responseVersion: string | null = null;
					const url = expectedVersion ? `/api/v1/i18n/${lang}?v=${encodeURIComponent(expectedVersion)}` : `/api/v1/i18n/${lang}`;
					const bundle = await $customFetch<Record<string, any>>(url, {
						onResponse({response}) {
							responseVersion = response?.headers?.get?.('x-i18n-version') ?? null;
						},
					});
					if (epoch !== sessionEpoch()) return;
					if (bundle) {
						this.i18n[lang] = bundle;
						delete this.i18nFailed[lang];
						const verifiedVersion = responseVersion || expectedVersion || '';
						if (verifiedVersion) {
							this.i18nVersions[lang] = verifiedVersion;
						} else {
							delete this.i18nVersions[lang];
						}
					}
				} catch (e: any) {
					if (epoch !== sessionEpoch()) return;
					if (!isServerUnreachable(e)) {
						this.i18nFailed[lang] = true;
					}
					console.error(`Failed to fetch i18n bundle (${lang}):`, e?.toString?.() ?? e);
				} finally {
					if (epoch === sessionEpoch()) inflightI18n.delete(requestKey);
				}
			})();
			inflightI18n.set(requestKey, task);
			return task;
		},
		updateBreadcrumbs(breadcrumbs: BreadcrumbType[]) {
			this.breadcrumbs = breadcrumbs;
		},
		formatDate(timestamp: string, format = 'L') {
			if (!timestamp) return '';
			return dayjs(timestamp)
				.locale(this.base?.language ?? 'en')
				.format(format);
		},
		async getBaseData() {
			this.bootState = 'booting';
			try {
				const {$customFetch} = useNuxtApp();
				const base = await $customFetch<Base>('/api/v1/base');
				if (base) {
					this.base = base;
					useThemeStore().setDefaultTheme(base.default_theme);
				}
				this.bootState = 'online';
			} catch (e: any) {
				if (isServerUnreachable(e)) {
					this.bootState = 'server-starting';
					this.lastBootError = e?.message ?? 'Network error';
					await this._pollUntilHealthy();
					await this.getBaseData();
				} else {
					// Server responded with a non-5xx error — proceed so auth pages still render
					console.error('Failed to fetch base data:', e.toString());
					this.bootState = 'online';
				}
			}
		},
		setRoles(roles: RoleResponse[]) {
			if (!this.base) return;
			const createdAt = new Map(this.base.roles.map(role => [role.id, role.created_at]));
			this.base.roles = roles
				.map(({id, name, is_builtin}) => ({id, name, is_builtin, created_at: createdAt.get(id) ?? new Date().toISOString()}))
				.sort((a, b) => a.name.localeCompare(b.name));
		},
		applyUserAccess({chat_provider_selector, images}: Pick<Base, 'chat_provider_selector' | 'images'>) {
			if (this.base) Object.assign(this.base, {chat_provider_selector, images});
		},
		/** Loads again what the current user may use, after an admin's change. */
		async refreshUserAccess() {
			try {
				const base = await useNuxtApp().$customFetch<Base>('/api/v1/base');
				if (base) this.applyUserAccess(base);
			} catch (e: any) {
				console.error('Failed to refresh what the user may use:', e?.toString());
			}
		},
		async _pollUntilHealthy() {
			let delay = 1000;
			const maxDelay = 10000;
			while (true) {
				// Wait with early-exit: check _retryNow every 100ms
				const deadline = Date.now() + delay;
				while (Date.now() < deadline) {
					if (_retryNow) {
						_retryNow = false;
						break;
					}
					await new Promise<void>(r => setTimeout(r, Math.min(100, deadline - Date.now())));
				}
				_retryNow = false;
				this.retryCount++;
				try {
					const {$customFetch} = useNuxtApp();
					await checkHealth();
					return; // Server is healthy
				} catch {
					delay = Math.min(delay * 2, maxDelay);
				}
			}
		},
		retryBoot() {
			_retryNow = true;
		},
		async getMe() {
			const myEpoch = sessionEpoch();
			this.auth.loading = true;
			try {
				const {$customFetch} = useNuxtApp();
				const user = await $customFetch<User>('/api/v1/users/@me');
				if (myEpoch !== sessionEpoch()) return;
				if (user) {
					this.setUser(user);
					await this.applyLanguage();
				}
			} catch (e: any) {
				if (myEpoch !== sessionEpoch()) return;
				if (isServerUnreachable(e)) {
					// Propagate so checkAuth keeps the boot screen rather than redirecting to login
					throw e;
				}
				this.auth.user = null;
				this.auth.isAuthenticated = false;
			} finally {
				if (myEpoch === sessionEpoch()) this.auth.loading = false;
			}
		},
		setUser(user: User) {
			if (this.lastUserId && this.lastUserId !== user.id) this.resetUserData();
			this.lastUserId = user.id;
			this.auth.user = user;
			this.preferences = user.preferences;
			void this.applyLanguage();
			if (user.preferences) useThemeStore().initFromUserPreferences(user.preferences.custom_theme_urls, user.preferences.theme_css_vars);
			this.auth.isAuthenticated = true;
		},
		async setup(email: string, username: string, password: string) {
			const {$customFetch} = useNuxtApp();
			const chatStore = useChatStore();
			const response = await $customFetch<AuthResponse>('/api/v1/auth/setup', {
				method: 'POST',
				body: {email, username, password},
			});
			if (response) {
				this.setUser(response.user);
				this.applyUserAccess(response);
				await Promise.all([this.getBaseData(), chatStore.init()]);
				await this.applyLanguage();
			}
			return response;
		},
		async register(email: string, username: string, password: string) {
			const {$customFetch} = useNuxtApp();
			const chatStore = useChatStore();
			const response = await $customFetch<AuthResponse>('/api/v1/auth/register', {
				method: 'POST',
				body: {email, username, password},
			});
			if (response) {
				this.setUser(response.user);
				this.applyUserAccess(response);
				await this.applyLanguage();
				await chatStore.init();
			}
			return response;
		},
		async login(email: string, password: string) {
			const {$customFetch} = useNuxtApp();
			const chatStore = useChatStore();
			const response = await $customFetch<AuthResponse>('/api/v1/auth/login', {
				method: 'POST',
				body: {email, password},
			});
			if (response) {
				this.setUser(response.user);
				this.applyUserAccess(response);
				await this.applyLanguage();
				await chatStore.init();
			}
			return response;
		},
		async logout() {
			if (native) clearInflight();
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), native ? 5000 : 30000);
			try {
				const {$customFetch} = useNuxtApp();
				await $customFetch('/api/v1/auth/logout', {method: 'POST', signal: controller.signal});
			} catch {
				if (!native) {
					this.toast(this.getTranslation('auth.errors.logout_failed'), {type: 'error'});
					return false;
				}
			} finally {
				clearTimeout(timeout);
			}
			clearSessionCredentials();
			this.auth.user = null;
			this.auth.isAuthenticated = false;
			this.preferences = null;
			this.resetUserData();
			void this.applyLanguage();
			return true;
		},
		resetUserData() {
			clearInflight();
			this.auth.loading = false;
			clearAllChatDrafts();
			clearImageCache();
			clearChatStoreCaches();
			clearModelStoreCaches();
			clearBudgetStoreCaches();
			useThemeStore().resetAccountTheme();
			clearPendingHighlights();
			clearCodeHighlightCache();
			clearNuxtState('upstream-gateways');
			inflightI18n.clear();
			useDeveloperStore().$reset();
			useGatewayModelsStore().$reset();
			useGatewayAdminStore().$reset();
			usePreferencesStore().$reset();
			useBudgetStore().$reset();
			useChatStore().$reset();
			useModelStore().$reset();
			useKnowledgeStore().$reset();
			useImageStore().$reset();
			useNoticeStore().reset();
			usePresetStore().$reset();
			useWorkspaceStore().$reset();
			useWorkspaceStore().clearPersisted();
			if (!flushSessionStorage(true)) this.toast(this.getTranslation('auth.errors.cleanup_failed'), {type: 'error'});
			useGuardStore().$reset();
			useMcpConnectionStore().$reset();
			useProviderBillingStore().$reset();
		},
		async applyLanguage() {
			if (!this.base) return;
			const epoch = sessionEpoch();
			const nextLanguage = this.preferences?.language ?? this.base.default_language;
			await this.ensureI18n(nextLanguage);
			if (epoch !== sessionEpoch()) return;
			if (this.base && nextLanguage === (this.preferences?.language ?? this.base.default_language)) {
				this.base.language = nextLanguage;
			}
		},
		/** Copies text and confirms it with a toast; `false` when the browser refuses. */
		async copyToClipboard(text: string): Promise<boolean> {
			try {
				if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
					console.error('Clipboard API is not available in this environment.');
					return false;
				}
				await navigator.clipboard.writeText(text);
				this.toast(this.getTranslation('common.copy_to_clipboard'), {description: text});
				return true;
			} catch (error) {
				console.error('Failed to copy text to clipboard:', error);
				return false;
			}
		},
		toast(title: string, options?: {description?: string; type?: 'success' | 'error' | 'warning' | 'info' | 'loading'; duration?: number}) {
			const {$toast} = useNuxtApp();
			const {description, type = 'info', duration} = options || {};

			let toast;
			switch (type) {
				case 'success':
					toast = $toast.success(title, {description, duration});
					break;
				case 'error':
					toast = $toast.error(title, {description, duration});
					break;
				case 'warning':
					toast = $toast.warning(title, {description, duration});
					break;
				case 'loading':
					toast = $toast.loading(title, {description, duration});
					break;
				default:
					toast = $toast.info(title, {description, duration});
			}
			return toast;
		},
		dismissToast(toast: any) {
			const {$toast} = useNuxtApp();
			if (!toast) {
				console.error('Invalid toast:', toast);
				return;
			}
			$toast.dismiss(toast);
		},
	},
});
