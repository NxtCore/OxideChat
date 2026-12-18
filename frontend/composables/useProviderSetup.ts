import {useMainStore} from '~/stores';
import type {ExchangeRate} from '~/types/generated/ExchangeRate';
import type {FixedModel} from '~/types/generated/FixedModel';
import type {Protocol} from '~/types/generated/Protocol';
import type {ProviderKind} from '~/types/generated/ProviderKind';
import type {ProviderReportedCost} from '~/types/generated/ProviderReportedCost';
import type {ProviderResponse} from '~/types/generated/ProviderResponse';
import type {TestProviderResponse} from '~/types/generated/TestProviderResponse';
import {CHAT_PROTOCOLS, DECISION_PROTOCOLS, KIND_CHAT_PROTOCOL, KIND_OWN_API, KIND_OWN_PROTOCOLS, MEDIA_PROTOCOLS, UPSTREAM_PATHS} from '~/types/generated/protocols';
import type {CloudFieldKey, CloudTemplate} from '~/utils/cloudProviders';
import {hostedTemplateOf, type HostedTemplate} from '~/utils/providerTemplates';

export type ReportedUnitOption = 'off' | ProviderReportedCost['unit'];
export const REPORTED_COST_UNITS: ReportedUnitOption[] = ['off', 'usd', 'currency', 'credits'];
export const CUSTOM_KINDS: ProviderKind[] = ['OPENAI_COMPAT', 'OPENAI', 'ANTHROPIC', 'GOOGLE'];
export const ROUTE_GROUPS = [
	{label: 'settings.providers.setup.group_media', protocols: MEDIA_PROTOCOLS},
	{label: 'settings.providers.protocols_group_decisions', protocols: DECISION_PROTOCOLS},
];
const ALL_PROTOCOLS = [...CHAT_PROTOCOLS, ...DECISION_PROTOCOLS, ...MEDIA_PROTOCOLS];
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
		fixedModels: false,
		models: [] as FixedModel[],
	});
	const hosted = ref<HostedTemplate | null>(null);
	const cloud = ref<CloudTemplate | null>(null);
	const cloudValues = reactive({} as Record<CloudFieldKey, string>);
	const existing = ref<ProviderResponse | null>(null);
	const testing = ref(false);
	const testResult = ref<TestProviderResponse | null>(null);
	const rates = ref<ExchangeRate[]>([]);

	watch(cloudValues, () => applyCloud(false));
	let tested = 0;
	watch(
		() => [form.kind, form.baseUrl, form.apiKey, form.googleAuth, form.protocols, form.chatProtocol, form.paths, form.vendor, form.fixedModels, form.models],
		() => {
			tested += 1;
			testResult.value = null;
		},
		{deep: true},
	);
	watch(
		() => form.fixedModels,
		fixed => {
			if (fixed && !form.models.length) form.models = [{...EMPTY_MODEL}];
		},
	);

	function applyCloud(start: boolean) {
		if (!cloud.value) return;
		const setup = cloud.value.build(cloudValues);
		form.kind = setup.kind;
		form.baseUrl = setup.baseUrl;
		form.paths = {...setup.paths};
		form.chatProtocol = setup.chatProtocol;
		form.vendor = setup.vendor;
		form.protocols = [];
		if (setup.region) form.region = setup.region;
		if (!start) return;
		form.googleAuth = setup.googleAuth;
		form.fixedModels = setup.fixedModels;
	}

	function applyReportedCost(cost: ProviderReportedCost | null | undefined) {
		form.reportedUnit = cost?.unit ?? 'off';
		form.reportedCurrency = cost?.currency ?? 'EUR';
		form.reportedCredit = cost?.usd_per_credit ?? '';
		form.reportedSource = cost?.source ?? '';
		form.reportedScale = cost?.scale ?? '';
	}

	function reset(kind: ProviderKind | '') {
		Object.assign(form, {name: '', apiKey: '', baseUrl: '', isEnabled: true, protocols: [], chatProtocol: null, paths: {}, kind, vendor: '', googleAuth: false, region: 'global', fixedModels: false, models: []});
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
			fixedModels: Boolean(provider.models),
			models: (provider.models ?? []).map(model => ({...model, alias: model.alias ?? ''})),
		});
		applyReportedCost(provider.reported_cost);
	}

	const kind = computed(() => form.kind || undefined);
	const editableEndpoint = computed(() => !hosted.value);
	const baseUrl = computed(() => form.baseUrl || hosted.value?.defaultBaseUrl || '');

	const ownProtocol = computed(() => (kind.value ? KIND_CHAT_PROTOCOL[kind.value] : undefined));
	const mainProtocol = computed(() => form.chatProtocol ?? ownProtocol.value ?? null);
	const ownProtocols = computed(() => {
		const own = kind.value ? (KIND_OWN_PROTOCOLS[kind.value] ?? []) : [];
		return mainProtocol.value ? [...own.filter(protocol => !CHAT_PROTOCOLS.includes(protocol)), mainProtocol.value] : own;
	});
	const ownApi = computed(() => (kind.value ? (KIND_OWN_API[kind.value] ?? []) : []).filter(protocol => !form.protocols.includes(protocol)));
	const nativeProtocols = computed(() => ALL_PROTOCOLS.filter(protocol => ownProtocols.value.includes(protocol) || form.protocols.includes(protocol)));
	const servedProtocols = computed(() => ALL_PROTOCOLS.filter(protocol => nativeProtocols.value.includes(protocol) || ownApi.value.includes(protocol)));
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
				.filter(([, custom]) => custom),
		);
	}

	function upstreamUrl(protocol: Protocol): string {
		return `${baseUrl.value.replace(/\/+$/, '')}${form.paths[UPSTREAM_PATHS[protocol]]?.trim() || UPSTREAM_PATHS[protocol]}`;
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
		const models = form.models.map(model => ({...model, id: model.id.trim(), alias: model.alias?.trim() || null}));
		const names = models.map(model => (model.alias ?? model.id).toLowerCase());
		if (!models.length || models.some(model => !model.id) || new Set(models.map(model => model.id)).size !== models.length || new Set(names).size !== names.length) return undefined;
		return models;
	}

	function settings(models: FixedModel[] | null) {
		return {
			protocols: form.protocols.filter(protocol => !ownProtocols.value.includes(protocol)),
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
		return null;
	}

	const canTest = computed(() => Boolean(existing.value) || ((form.apiKey.length > 0 || form.googleAuth) && Boolean(baseUrl.value)));

	async function test(): Promise<TestProviderResponse | null> {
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
				saved && !form.apiKey && form.googleAuth === saved.google_auth
					? await testSavedProvider<TestProviderResponse>(saved.id)
					: await testProviderConfig<TestProviderResponse>({kind: kind.value, base_url: baseUrl.value, ...(form.googleAuth ? {} : {api_key: form.apiKey}), ...settings(models)});
			if (run !== tested) return null;
			testResult.value = result;
			if (result.success && !result.endpoint_checked) store.toast(store.getTranslation('settings.providers.test_fixed', {count: result.models_found}), {type: 'info'});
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
			region: form.region === 'global' ? null : form.region,
			...settings(fixedModels() ?? null),
		};
		if (form.apiKey && !form.googleAuth) body.api_key = form.apiKey;
		const saved = (await saveProvider(existing.value?.id, body)) as ProviderResponse;
		form.apiKey = '';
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
		ownProtocol,
		mainProtocol,
		ownProtocols,
		ownApi,
		servedProtocols,
		defaultMovable,
		currencyOptions,
		selectedRate,
		canTest,
		startHosted,
		startCustom,
		load,
		locked,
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
