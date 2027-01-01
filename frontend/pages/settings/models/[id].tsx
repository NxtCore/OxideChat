import {View, Text} from 'nsh';
import {unref, each} from '../../../lib/vue';
import {DisabledArea, HtmlImg, Markup} from '../../../ui/html';
import SettingsPage from '../../../components/settings/SettingsPage';
import ConfigFileNotice from '../../../components/settings/ConfigFileNotice';
import SettingsDetailSkeleton from '../../../components/settings/DetailSkeleton';
import SettingsModelsGeneralTab from '../../../components/settings/models/GeneralTab';
import SettingsModelsPromptTab from '../../../components/settings/models/PromptTab';
import SettingsModelsParametersTab from '../../../components/settings/models/ParametersTab';
import SettingsModelsProvidersTab from '../../../components/settings/models/ProvidersTab';
import SettingsModelsAccessTab from '../../../components/settings/models/AccessTab';
import {ShadButton, ShadTabs, ShadTabsList, ShadTabsTrigger} from '../../../ui';
import {ArrowLeft, Bot} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useIconsStore} from '../../../stores/icons';
import {sanitizeSvg} from '../../../utils/sanitizeSvg';
import {ADMIN_TEAMS_VIEW} from '../../../../legacy/types/generated/permissions';
import type {ModelField} from '../../../../legacy/types/generated/ModelField';
import type {ModelPricing} from '../../../../legacy/types/generated/ModelPricing';
import {useRoute, useRouter} from '../../../lib/nuxt';
import {ref, computed, reactive, onMounted} from '../../../lib/vue';
import {draftFromSheet, sheetFromDraft, PricingDraftError} from '../../../../legacy/utils/pricing';
import {useSettingsForm} from '../../../composables/useSettingsForm';
import {modelPricing, adminModel, deleteModelPricing, patchAdminModel} from '../../../composables/api/models';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.models', titleFallback: 'Model Settings'};

const FIELD_LABELS: Record<ModelField, string> = {
	enabled: 'settings.models.active',
	name: 'settings.models.editor.display_name',
	description: 'settings.models.editor.description',
	system_prompt: 'settings.models.editor.system_prompt',
	parameters: 'settings.models.editor.parameters',
	price: 'settings.models.editor.pricing',
};

export default function PagesSettingsModelsId(props: ComponentProps) {
	const store = useMainStore();
	const iconStore = useIconsStore();
	const route = useRoute();
	const router = useRouter();

	const modelId = route.params.id as string;
	const model = ref<Record<string, any> | null>(null);
	const loading = ref(true);
	const currentTab = ref('general');
	const originalData = ref<string>('');
	const pricing = ref<ModelPricing | null>(null);

	const canViewAccess = computed(() => store.hasPermission(ADMIN_TEAMS_VIEW));
	const tabs = computed(() => [
		{key: 'general', label: 'settings.models.editor.general_info'},
		{key: 'prompt', label: 'settings.models.editor.core_prompt'},
		{key: 'parameters', label: 'settings.models.editor.parameters'},
		{key: 'providers', label: 'settings.models.editor.providers'},
		...(canViewAccess.value ? [{key: 'access', label: 'settings.models.editor.access'}] : []),
	]);

	const samplingKeys = [
		'temperature',
		'max_tokens',
		'top_p',
		'top_k',
		'frequency_penalty',
		'presence_penalty',
		'seed',
		'stop',
		'logprobs',
		'top_logprobs',
		'parallel_tool_calls',
	] as const;

	const formData = reactive({
		display_name: '',
		description: '',
		is_enabled: true,
		system_prompt: '',
		icon: '',
		sampling: Object.fromEntries(samplingKeys.map(key => [key, null])) as Record<(typeof samplingKeys)[number], any>,
		reasoning_effort: null as string | null,
		reasoning_budget_tokens: null as number | null,
		pricing: draftFromSheet(null),
	});

	const settingsForm = useSettingsForm({
		value: () => formData,
		restore: saved => Object.assign(formData, saved),
		savedKey: 'settings.models.save_success',
		errorKey: 'settings.models.save_error',
		save: saveModel,
	});

	const managedFields = computed<ModelField[]>(() => model.value?.managed_by_config_file ?? []);
	const managedLabels = computed(() => managedFields.value.map(field => store.getTranslation(FIELD_LABELS[field])).join(', '));
	const modelCapabilities = computed<string[]>(() => model.value?.capabilities ?? []);

	const providerIcon = computed(() => {
		if (!model.value) return null;
		const icon = iconStore.getProviderIcon(model.value.provider.name, model.value.model_id);
		if (icon?.type === 'svg') return {...icon, icon: sanitizeSvg(icon.icon)};
		return icon;
	});

	onMounted(loadModel);

	function populateForm(data: Record<string, any>) {
		formData.display_name = data.display_name || '';
		formData.description = data.description || '';
		formData.is_enabled = data.is_enabled ?? true;
		formData.system_prompt = data.system_prompt || '';
		formData.icon = data.icon || '';

		const s = data.sampling ?? {};
		for (const key of samplingKeys) formData.sampling[key] = s[key] ?? null;
		formData.sampling.stop = Array.isArray(s.stop) && s.stop.length > 0 ? [...s.stop] : null;

		const es = data.extra_settings ?? {};
		formData.reasoning_effort = es.reasoning_effort ?? null;
		formData.reasoning_budget_tokens = es.reasoning_budget_tokens ?? null;
	}

	async function loadPricing() {
		try {
			pricing.value = (await modelPricing(modelId)) as ModelPricing;
			formData.pricing = draftFromSheet(pricing.value?.override_pricing);
		} catch (e) {
			console.error(e);
		}
	}

	function markLoaded() {
		originalData.value = JSON.stringify(formData);
		settingsForm.markSaved();
	}

	async function loadModel() {
		loading.value = true;
		try {
			const res = await adminModel(modelId);
			if (res) {
				model.value = res as Record<string, any>;
				populateForm(model.value);
				markLoaded();
				await loadPricing();
				markLoaded();
			}
		} catch (e) {
			console.error(e);
			store.toast(store.getTranslation('settings.models.not_found'), {type: 'error'});
		} finally {
			loading.value = false;
		}
	}

	async function removePricingOverride() {
		if (!(await settingsForm.confirmDiscard())) return;
		try {
			await deleteModelPricing(modelId);
			await loadPricing();
			markLoaded();
			store.toast(store.getTranslation('settings.models.editor.pricing_deleted'), {type: 'success'});
		} catch (e: any) {
			store.toast(store.getTranslation('settings.models.save_error'), {type: 'error', description: errorMessage(e, '')});
		}
	}

	function buildPricingPayload(): Record<string, any> {
		try {
			return sheetFromDraft(formData.pricing);
		} catch (error) {
			if (error instanceof PricingDraftError) throw new Error(store.getTranslation(error.message));
			throw error;
		}
	}

	function buildPatchPayload(): Record<string, any> {
		const original = JSON.parse(originalData.value) as typeof formData;
		const patch: Record<string, any> = {};

		const scalarKeys = ['display_name', 'description', 'is_enabled', 'system_prompt', 'icon', 'reasoning_effort', 'reasoning_budget_tokens'] as const;
		for (const key of scalarKeys) {
			const cur = formData[key];
			if (JSON.stringify(cur) !== JSON.stringify(original[key])) {
				patch[key] = cur === '' ? null : cur;
			}
		}

		const samplingPatch: Record<string, any> = {};
		for (const key of samplingKeys) {
			if (JSON.stringify(formData.sampling[key]) !== JSON.stringify(original.sampling[key])) {
				samplingPatch[key] = formData.sampling[key];
			}
		}
		if (Object.keys(samplingPatch).length > 0) {
			patch.sampling = samplingPatch;
		}

		if (JSON.stringify(formData.pricing) !== JSON.stringify(original.pricing)) {
			patch.pricing = buildPricingPayload();
		}

		return patch;
	}

	async function saveModel() {
		try {
			await patchAdminModel(modelId, buildPatchPayload());
		} catch (error: any) {
			const reason = error?.data?.errors?.[0]?.details?.reason ?? error?.data?.details?.reason;
			if (reason) throw new Error(store.getTranslation(`pricing.error.${reason}`));
			throw error;
		}
		model.value = (await adminModel(modelId)) as Record<string, any>;
		populateForm(model.value);
		await loadPricing();
		originalData.value = JSON.stringify(formData);
	}

	return (
		<SettingsPage
			title={model.value ? model.value.display_name : store.getTranslation('settings.models.editor.loading')}
			description={model.value ? `${model.value.provider.name} • ${model.value.model_id}` : undefined}
			form={unref(settingsForm)}
			leadingSlot={() => (
				<>
					<ShadButton
						class='shrink-0'
						variant='ghost'
						size='icon'
						testID='model-editor-back'
						onClick={() => {
							router.push('/settings/models');
						}}
					>
						<ArrowLeft class='h-4 w-4' />
					</ShadButton>
					<View class='flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted'>
						<If
							when={model.value?.icon}
							else={
								<If
									when={providerIcon.value?.type === 'svg'}
									else={
										<If when={providerIcon.value?.type === 'png'} else={<Bot class='h-5 w-5 text-muted-foreground' />}>
											<HtmlImg class='shrink h-5 w-5' src={providerIcon.value.icon} alt='' />
										</If>
									}
								>
									<Markup
										class='shrink h-5 w-5 flex items-center justify-center [&>svg]:h-full [&>svg]:w-full text-muted-foreground'
										html={providerIcon.value.icon}
									/>
								</If>
							}
						>
							<HtmlImg class='shrink h-full w-full object-cover' src={model.value.icon} alt='' />
						</If>
					</View>
				</>
			)}
		>
			<If
				when={loading.value}
				else={
					<If
						when={!model.value}
						else={
							<>
								<If when={managedFields.value.length > 0}>
									<View class='mb-5 block'>
										<ConfigFileNotice hint='model' args={{fields: managedLabels.value}} testID='model-config-file' />
									</View>
								</If>
								<ShadTabs
									class='mb-5 w-full'
									modelValue={currentTab.value}
									onUpdateModelValue={($value: any) => {
										currentTab.value = $value;
									}}
								>
									<ShadTabsList>
										<Each of={each(tabs.value)} key={tab => tab.key}>
											{tab => (
												<ShadTabsTrigger value={tab().key}>
													<Text class='shrink min-w-auto'>{store.getTranslation(tab().label)}</Text>
												</ShadTabsTrigger>
											)}
										</Each>
									</ShadTabsList>
								</ShadTabs>
								<SettingsModelsGeneralTab form={formData} model={model.value} classList={{hidden: !(currentTab.value === 'general')}} />
								<DisabledArea disabled={managedFields.value.includes('system_prompt')}>
									<SettingsModelsPromptTab form={formData} classList={{hidden: !(currentTab.value === 'prompt')}} />
								</DisabledArea>
								<DisabledArea disabled={managedFields.value.includes('parameters')}>
									<SettingsModelsParametersTab
										form={formData}
										capabilities={modelCapabilities.value}
										classList={{hidden: !(currentTab.value === 'parameters')}}
									/>
								</DisabledArea>
								<SettingsModelsProvidersTab
									modelId={unref(modelId)}
									active={currentTab.value === 'providers'}
									form={formData}
									pricing={pricing.value}
									isPriceManaged={managedFields.value.includes('price')}
									onRemoveOverride={removePricingOverride}
									classList={{hidden: !(currentTab.value === 'providers')}}
								/>
								<If when={canViewAccess.value}>
									<SettingsModelsAccessTab
										modelId={unref(modelId)}
										active={currentTab.value === 'access'}
										classList={{hidden: !(currentTab.value === 'access')}}
									/>
								</If>
							</>
						}
					>
						<View class='flex items-center justify-center py-12 text-muted-foreground'>
							<Text class='shrink min-w-auto' web={{element: 'p'}}>
								{store.getTranslation('settings.models.not_found')}
							</Text>
						</View>
					</If>
				}
			>
				<SettingsDetailSkeleton tabs />
			</If>
		</SettingsPage>
	);
}
