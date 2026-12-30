import {reactive, ref, watch, computed} from '../lib/vue';
import {exchangeRates, testSavedProvider, testProviderConfig, saveProvider} from './api/providers';
import {useMainStore} from '../stores';
import type {ExchangeRate} from '../../legacy/types/generated/ExchangeRate';
import type {FixedModel} from '../../legacy/types/generated/FixedModel';
import type {Protocol} from '../../legacy/types/generated/Protocol';
import type {ProviderKind} from '../../legacy/types/generated/ProviderKind';
import type {ProviderReportedCost} from '../../legacy/types/generated/ProviderReportedCost';
import type {ProviderResponse} from '../../legacy/types/generated/ProviderResponse';
import type {TestProviderResponse} from '../../legacy/types/generated/TestProviderResponse';
import {KIND_VENDOR, PRICING_REGIONS, REGIONAL_VENDORS, VENDOR_PROFILES} from '../../legacy/types/generated/vendors';
import {
	CHAT_PROTOCOLS,
	DECISION_PROTOCOLS,
	KIND_CHAT_PROTOCOL,
	KIND_OWN_API,
	KIND_OWN_PROTOCOLS,
	MEDIA_PROTOCOLS,
	UPSTREAM_PATHS,
} from '../../legacy/types/generated/protocols';
import type {CloudFieldKey, CloudTemplate} from '../../legacy/utils/cloudProviders';
import {hostedTemplateOf, type HostedTemplate} from '../../legacy/utils/providerTemplates';

export type ReportedUnitOption = 'off' | ProviderReportedCost['unit'];
export const REPORTED_COST_UNITS: ReportedUnitOption[] = ['off', 'usd', 'currency', 'credits'];
export const CUSTOM_KINDS: ProviderKind[] = ['OPENAI_COMPAT', 'OPENAI', 'ANTHROPIC', 'GOOGLE', 'BEDROCK'];
export const ROUTE_GROUPS = [
	{label: 'settings.providers.setup.group_media', protocols: MEDIA_PROTOCOLS},
	{label: 'settings.providers.protocols_group_decisions', protocols: DECISION_PROTOCOLS},
];
const ALL_PROTOCOLS = [...CHAT_PROTOCOLS, ...DECISION_PROTOCOLS, ...MEDIA_PROTOCOLS];
/** What a Veo model is unless the admin says otherwise; the catalog may not know it yet. */
const VIDEO_MODEL = {capabilities: ['VIDEO_GENERATION'], output_modalities: ['VIDEO']};
const EMPTY_MODEL: FixedModel = {id: '', alias: '', capabilities: [], input_modalities: [], output_modalities: []};

/** The provider form, shared by the setup wizard and a saved provider's page. */
export function useProviderSetup() {
	const store = useMainStore();

	const form = reactive({
		name: '',
		apiKey: '',
		baseUrl: '',
		isEnabled: true,
		reportedUnit: 'off' as ReportedUnitOption,
		reportedCurrency: 'EUR',
		reportedCredit: '' as string | number,
		reportedSource: '',
		reportedScale: '' as string | number,
		protocols: [] as Protocol[],
		chatProtocol: null as Protocol | null,
		paths: {} as Record<string, string>,
		kind: '' as ProviderKind | '',
		vendor: '',
		googleAuth: false,
		region: 'global',
		awsAuth: false,
		awsRegion: '',
		awsKeyId: '',
		awsSecret: '',
		fixedModels: false,
		models: [] as FixedModel[],
	});
	const hosted = ref<HostedTemplate | null>(null);
	const cloud = ref<CloudTemplate | null>(null);
	const cloudValues = reactive({} as Record<CloudFieldKey, string>);
	const existing = ref<ProviderResponse | null>(null);
	const savedConnection = ref('');
	const testing = ref(false);
	const testResult = ref<TestProviderResponse | null>(null);
	const rates = ref<ExchangeRate[]>([]);

	watch(cloudValues, () => applyCloud(false));
	let tested = 0;
	watch(
		() => [
			form.kind,
			form.baseUrl,
			form.apiKey,
			form.googleAuth,
			form.awsAuth,
			form.awsRegion,
			form.awsKeyId,
			form.awsSecret,
			form.protocols,
			form.chatProtocol,
			form.paths,
			form.vendor,
			form.fixedModels,
			form.models,
		],
		() => {
			tested += 1;
			testResult.value = null;
		},
		{deep: true}
	);
	watch(
		() => form.kind,
		value => {
			if (value === 'BEDROCK') form.googleAuth = false;
			else form.awsAuth = false;
		}
	);
	watch(
		() => form.fixedModels,
		fixed => {
			if (fixed && !form.models.length) form.models = [{...EMPTY_MODEL}];
		}
	);

	let templateRegion: string | undefined;

	function applyCloud(start: boolean) {
		if (!cloud.value) return;
		const setup = cloud.value.build(cloudValues);
		const kindChanged = form.kind !== setup.kind;
		form.kind = setup.kind;
		form.baseUrl = setup.baseUrl;
		form.paths = {...setup.paths};
		form.chatProtocol = setup.chatProtocol;
		form.vendor = setup.vendor;
		form.protocols = [];
		if (setup.region && (start || setup.region !== templateRegion)) form.region = setup.region;
		templateRegion = setup.region;
		if (setup.awsRegion) form.awsRegion = setup.awsRegion;
		if (start || kindChanged) form.fixedModels = setup.fixedModels;
		if (start) form.googleAuth = setup.googleAuth;
	}

	function applyReportedCost(cost: ProviderReportedCost | null | undefined) {
		form.reportedUnit = cost?.unit ?? 'off';
		form.reportedCurrency = cost?.currency ?? 'EUR';
		form.reportedCredit = cost?.usd_per_credit ?? '';
		form.reportedSource = cost?.source ?? '';
		form.reportedScale = cost?.scale ?? '';
	}

	function reset(kind: ProviderKind | '') {
		Object.assign(form, {
			name: '',
			apiKey: '',
			baseUrl: '',
			isEnabled: true,
			protocols: [],
			chatProtocol: null,
			paths: {},
			kind,
			vendor: '',
			googleAuth: false,
			region: 'global',
			awsAuth: false,
			awsRegion: '',
			awsKeyId: '',
			awsSecret: '',
			fixedModels: false,
			models: [],
		});
		applyReportedCost(null);
		existing.value = null;
		testResult.value = null;
		hosted.value = null;
		cloud.value = null;
		for (const key of Object.keys(cloudValues) as CloudFieldKey[]) delete cloudValues[key];
	}

	function startHosted(template: HostedTemplate) {
		reset(template.kind);
		hosted.value = template;
		form.name = template.name;
		form.baseUrl = template.defaultBaseUrl;
		form.protocols = [...(template.defaultProtocols ?? [])];
		applyReportedCost(template.defaultReportedCost);
	}

	function startCustom(template?: CloudTemplate) {
		reset('OPENAI_COMPAT');
		form.name = template?.name ?? '';
		if (!template) return;
		cloud.value = template;
		for (const field of template.fields) cloudValues[field.key] = field.initial ?? '';
		applyCloud(true);
	}

	function load(provider: ProviderResponse) {
		reset(provider.kind);
		existing.value = provider;
		hosted.value = hostedTemplateOf(provider) ?? null;
		Object.assign(form, {
			name: provider.name,
			baseUrl: provider.base_url,
			isEnabled: provider.is_enabled,
			protocols: [...(provider.protocols ?? [])],
			chatProtocol: provider.chat_protocol ?? null,
			paths: {...(provider.paths ?? {})},
			vendor: provider.vendor ?? '',
			googleAuth: provider.google_auth ?? false,
			region: provider.region ?? 'global',
			awsAuth: Boolean(provider.aws),
			awsRegion: provider.aws?.region ?? '',
			fixedModels: Boolean(provider.models),
			models: (provider.models ?? []).map(model => ({...model, alias: model.alias ?? ''})),
		});
		applyReportedCost(provider.reported_cost);
		savedConnection.value = connectionSnapshot();
	}

	const kind = computed(() => form.kind || undefined);
	const editableEndpoint = computed(() => !hosted.value);
	const baseUrl = computed(() => form.baseUrl || hosted.value?.defaultBaseUrl || '');
	const host = computed(() => {
		try {
			return new URL(baseUrl.value).hostname.toLowerCase();
		} catch {
			return '';
		}
	});
	const hostVendor = computed(
		() => Object.entries(VENDOR_PROFILES).find(([, hosts]) => hosts.some(h => (h.startsWith('.') ? host.value.endsWith(h) : host.value === h)))?.[0]
	);
	const autoVendor = computed(() => hostVendor.value ?? (kind.value ? KIND_VENDOR[kind.value] : null) ?? null);
	const vendor = computed(() => form.vendor.trim() || autoVendor.value);
	const pricingRegions = computed(() => (vendor.value ? (REGIONAL_VENDORS[vendor.value] ?? []) : []));
	watch(pricingRegions, regions => {
		if (!regions.includes(form.region as (typeof PRICING_REGIONS)[number])) form.region = 'global';
	});

	const ownProtocol = computed(() => (kind.value ? KIND_CHAT_PROTOCOL[kind.value] : undefined));
	const mainProtocol = computed(() => form.chatProtocol ?? ownProtocol.value ?? null);
	const ownProtocols = computed(() => {
		const own = kind.value ? (KIND_OWN_PROTOCOLS[kind.value] ?? []) : [];
		return mainProtocol.value ? [...own.filter(protocol => !CHAT_PROTOCOLS.includes(protocol)), mainProtocol.value] : own;
	});
	/** Cohere's v2 rerank would replace the working rerank of a kind that has its own, unless the provider was saved with it. */
	const takesRerankV2 = computed(() => {
		const own = kind.value ? [...(KIND_OWN_PROTOCOLS[kind.value] ?? []), ...(KIND_OWN_API[kind.value] ?? [])] : [];
		const saved = existing.value?.kind === kind.value && existing.value?.protocols?.includes('rerank_v2');
		return Boolean(saved) || !own.includes('rerank');
	});
	const listed = computed(() => form.protocols.filter(protocol => protocol !== 'rerank_v2' || takesRerankV2.value));
	const ownApi = computed(() => {
		const own = kind.value ? (KIND_OWN_API[kind.value] ?? []) : [];
		const veo: Protocol[] = kind.value === 'GOOGLE' && form.paths[UPSTREAM_PATHS.videos]?.trim() ? ['videos'] : [];
		return [...own, ...veo].filter(protocol => !listed.value.includes(protocol));
	});
	const nativeProtocols = computed(() => ALL_PROTOCOLS.filter(protocol => ownProtocols.value.includes(protocol) || listed.value.includes(protocol)));
	const servedProtocols = computed(() => ALL_PROTOCOLS.filter(protocol => nativeProtocols.value.includes(protocol) || ownApi.value.includes(protocol)));
	function offered(protocol: Protocol): boolean {
		return protocol !== 'rerank_v2' || takesRerankV2.value;
	}

	/** Only an OpenAI-compatible server may speak another chat protocol than its kind's. */
	const defaultMovable = computed(() => kind.value === 'OPENAI_COMPAT');

	function locked(protocol: Protocol): boolean {
		if (ownApi.value.includes(protocol)) return true;
		if (!ownProtocols.value.includes(protocol)) return false;
		return !defaultMovable.value || !CHAT_PROTOCOLS.includes(protocol) || !form.protocols.some(entry => CHAT_PROTOCOLS.includes(entry));
	}

	function makeDefault(protocol: Protocol) {
		const previous = mainProtocol.value;
		form.chatProtocol = protocol;
		form.protocols = [...form.protocols.filter(entry => entry !== protocol && entry !== previous), ...(previous ? [previous] : [])];
	}

	function toggleProtocol(protocol: Protocol, checked: boolean) {
		if (!checked && protocol === mainProtocol.value) {
			const next = form.protocols.find(entry => CHAT_PROTOCOLS.includes(entry));
			if (!next) return;
			form.chatProtocol = next;
			form.protocols = form.protocols.filter(entry => entry !== next);
			return;
		}
		const rest = form.protocols.filter(entry => entry !== protocol);
		form.protocols = checked ? [...rest, protocol] : rest;
	}

	function customPaths(): Record<string, string> {
		return Object.fromEntries(
			Object.entries(form.paths)
				.map(([usual, custom]) => [usual, custom.trim()])
				.filter(([, custom]) => custom)
		);
	}

	/** Stored responses are read below the path of the Responses route, so they have none of their own. */
	function upstreamPath(protocol: Protocol): string {
		if (protocol === 'stored_responses') return `${upstreamPath('responses').replace(/\/+$/, '')}/{id}`;
		return form.paths[UPSTREAM_PATHS[protocol]]?.trim() || UPSTREAM_PATHS[protocol];
	}

	function upstreamUrl(protocol: Protocol): string {
		return `${baseUrl.value.replace(/\/+$/, '')}${upstreamPath(protocol)}`;
	}

	const currencyOptions = computed(() => {
		const codes = rates.value.map(rate => rate.currency).filter(code => code !== 'USD');
		return codes.length > 0 ? codes : ['EUR'];
	});
	const selectedRate = computed(() => rates.value.find(rate => rate.currency === form.reportedCurrency) ?? null);

	async function loadRates() {
		try {
			rates.value = await exchangeRates();
		} catch (e) {
			console.error('Failed to load exchange rates:', e);
		}
	}

	function reportedCost(): ProviderReportedCost | null | undefined {
		if (form.reportedUnit === 'off') return null;
		const cost: ProviderReportedCost = {unit: form.reportedUnit};
		const source = form.reportedSource.trim();
		if (source) cost.source = source;
		if (form.reportedUnit === 'currency') cost.currency = form.reportedCurrency;
		const scale = String(form.reportedScale ?? '').trim();
		if (scale) {
			if (!(Number(scale) > 0)) return undefined;
			cost.scale = scale;
		}
		if (form.reportedUnit === 'credits') {
			const credit = String(form.reportedCredit ?? '').trim();
			if (!(Number(credit) > 0)) return undefined;
			cost.usd_per_credit = credit;
		}
		return cost;
	}

	function fixedModels(): FixedModel[] | null | undefined {
		if (!form.fixedModels) return null;
		const videos = kind.value === 'GOOGLE' && form.paths[UPSTREAM_PATHS.videos]?.trim();
		const isVeo = (model: FixedModel) => videos && model.id.trim().toLowerCase().startsWith('veo') && !model.capabilities.length && !model.output_modalities.length;
		const models = form.models.map(model => ({...model, ...(isVeo(model) && VIDEO_MODEL), id: model.id.trim(), alias: model.alias?.trim() || null, chat_protocol: model.chat_protocol || undefined}));
		const names = models.map(model => (model.alias ?? model.id).toLowerCase());
		if (!models.length || models.some(model => !model.id) || new Set(models.map(model => model.id)).size !== models.length || new Set(names).size !== names.length)
			return undefined;
		return models;
	}

	function settings(models: FixedModel[] | null) {
		return {
			protocols: listed.value.filter(protocol => !ownProtocols.value.includes(protocol)),
			paths: customPaths(),
			chat_protocol: form.chatProtocol && form.chatProtocol !== ownProtocol.value ? form.chatProtocol : null,
			vendor: form.vendor.trim() || null,
			models,
			google_auth: form.googleAuth,
		};
	}

	/** The translation key of the first problem that keeps the form from being saved. */
	function problem(): string | null {
		if (editableEndpoint.value && !form.baseUrl.trim()) return 'settings.providers.setup.base_url_required';
		if (!form.name.trim() && !hosted.value) return 'settings.providers.setup.name_required';
		if (reportedCost() === undefined) return 'settings.providers.reported_cost_invalid';
		if (fixedModels() === undefined) return 'settings.providers.models_invalid';
		if (form.awsAuth && awsBody() === undefined) return 'settings.providers.setup.aws_required';
		if (needsApiKey.value) return 'settings.providers.setup.bedrock_key_required';
		return null;
	}

	/** The AWS credentials to send: undefined when incomplete, null when the stored ones stay. */
	function awsBody(): {region: string; access_key_id: string; secret_access_key: string} | null | undefined {
		const typed = form.awsKeyId.trim() || form.awsSecret;
		if (!typed && existing.value?.aws?.region === form.awsRegion.trim()) return null;
		if (!form.awsRegion.trim() || !form.awsKeyId.trim() || !form.awsSecret) return undefined;
		return {region: form.awsRegion.trim(), access_key_id: form.awsKeyId.trim(), secret_access_key: form.awsSecret};
	}

	function connectionSnapshot() {
		return JSON.stringify([kind.value, baseUrl.value, settings(fixedModels() ?? null), form.fixedModels]);
	}

	const replacingAws = computed(() => kind.value === 'BEDROCK' && Boolean(existing.value?.aws) && !form.awsAuth);
	const needsApiKey = computed(() => replacingAws.value && !form.apiKey.trim());
	const testMode = computed(() => {
		if (!baseUrl.value || needsApiKey.value) return null;
		if (form.awsAuth) {
			const aws = awsBody();
			if (aws === undefined) return null;
			if (aws) return 'inline';
		} else if (!form.googleAuth && form.apiKey) return 'inline';
		const saved = existing.value;
		if (!saved) return form.googleAuth ? 'inline' : null;
		if (form.awsAuth === Boolean(saved.aws) && connectionSnapshot() === savedConnection.value) return 'saved';
		return form.awsAuth || (!form.googleAuth && saved.has_api_key) ? null : 'inline';
	});
	const canTest = computed(() => testMode.value !== null);

	async function test(): Promise<TestProviderResponse | null> {
		if (!canTest.value) return null;
		const models = fixedModels();
		if (models === undefined) {
			store.toast(store.getTranslation('settings.providers.models_invalid'), {type: 'error'});
			return null;
		}
		testing.value = true;
		const run = tested;
		try {
			const saved = existing.value;
			const result =
				saved && testMode.value === 'saved'
					? await testSavedProvider<TestProviderResponse>(saved.id)
					: await testProviderConfig<TestProviderResponse>({
							kind: kind.value,
							base_url: baseUrl.value,
							...(form.googleAuth || form.awsAuth ? {} : {api_key: form.apiKey}),
							...(form.awsAuth ? {aws: awsBody() ?? undefined} : {}),
							...settings(models),
						});
			if (run !== tested) return null;
			testResult.value = result;
			if (result.success && !result.endpoint_checked)
				store.toast(store.getTranslation('settings.providers.test_fixed', {count: result.models_found}), {type: 'info'});
			else if (result.success) store.toast(store.getTranslation('settings.providers.test_success', {count: result.models_found}), {type: 'success'});
			else store.toast(store.getTranslation('settings.providers.test_failed'), {type: 'error', description: result.message});
			return result;
		} catch (e: any) {
			if (run !== tested) return null;
			testResult.value = {success: false, models_found: 0, message: e?.message ?? '', endpoint_checked: true};
			store.toast(store.getTranslation('settings.providers.test_failed'), {type: 'error', description: e?.message});
			return null;
		} finally {
			testing.value = false;
		}
	}

	/** Saves the form; throws when the server refuses it. Returns the saved provider. */
	async function save(): Promise<ProviderResponse> {
		const body: Record<string, unknown> = {
			kind: kind.value,
			name: form.name.trim() || hosted.value?.name || '',
			base_url: baseUrl.value,
			is_enabled: form.isEnabled,
			reported_cost: reportedCost(),
			region: pricingRegions.value.includes(form.region as (typeof PRICING_REGIONS)[number]) ? form.region : null,
			...settings(fixedModels() ?? null),
		};
		if (form.apiKey && !form.googleAuth && !form.awsAuth) body.api_key = form.apiKey;
		if (form.awsAuth) {
			const aws = awsBody();
			if (aws) body.aws = aws;
		} else if (existing.value?.aws) body.aws = null;
		const saved = (await saveProvider(existing.value?.id, body)) as ProviderResponse;
		form.apiKey = '';
		form.awsKeyId = '';
		form.awsSecret = '';
		if (saved?.id) existing.value = saved;
		return saved;
	}

	return reactive({
		form,
		hosted,
		cloud,
		cloudValues,
		existing,
		testing,
		testResult,
		kind,
		editableEndpoint,
		baseUrl,
		host,
		hostVendor,
		autoVendor,
		vendor,
		pricingRegions,
		ownProtocol,
		mainProtocol,
		ownProtocols,
		ownApi,
		servedProtocols,
		defaultMovable,
		currencyOptions,
		selectedRate,
		replacingAws,
		canTest,
		startHosted,
		startCustom,
		load,
		locked,
		offered,
		makeDefault,
		toggleProtocol,
		upstreamUrl,
		loadRates,
		problem,
		test,
		save,
	});
}

export type ProviderSetup = ReturnType<typeof useProviderSetup>;
