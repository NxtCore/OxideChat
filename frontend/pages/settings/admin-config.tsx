import {View, Text} from 'nsh';
import {unref, each} from '../../lib/vue';
import {HtmlImg} from '../../ui/html';
import SettingsPage from '../../components/settings/SettingsPage';
import SettingsRow from '../../components/settings/Row';
import ImagePicker from '../../components/ImagePicker';
import SettingsAssignmentPicker from '../../components/settings/AssignmentPicker';
import SettingsOAuthProvidersCard from '../../components/settings/OAuthProvidersCard';
import {
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
	ShadInput,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadSwitch,
	ShadBadge,
	ShadButton,
} from '../../ui';
import {ADMIN_CONFIG_EDIT} from '../../../legacy/types/generated/permissions';
import {computed, onMounted, reactive, ref} from '../../lib/vue';
import {useMainStore} from '../../stores';
import {useThemeStore} from '../../stores/theme';
import {hasThemeVars, isSameTheme} from '../../lib/theme-utils';
import {DEFAULT_STARTER_KEYS, MAX_STARTERS, MAX_STARTER_LEN} from '../../../legacy/utils/starters';
import DefaultModelPicker from '../../components/settings/DefaultModelPicker';
import ProviderAllowlistEditor from '../../components/settings/ProviderAllowlistEditor';
import {AlertTriangle} from '../../lib/icons';
import type {ModelList} from '../../../legacy/types/chat';
import type {AssignmentTarget} from '../../../legacy/types/assignments';
import {useRoute} from '../../lib/nuxt';
import {copyAllowlists, emptyAllowlistError} from '../../../legacy/utils/providerRouting';
import {useSettingsForm} from '../../composables/useSettingsForm';
import {patchAdminConfig} from '../../composables/api/app';
import {useAssignments} from '../../composables/useAssignments';
import {useConfigFile} from '../../composables/useConfigFile';
import {adminModelsPath} from '../../composables/api/models';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.admin_config', titleFallback: 'Configuration'};

export default function PagesSettingsAdminConfig(props: ComponentProps) {
	const TABS = ['general', 'chat', 'images', 'providers', 'sign_in'];
	const NO_THEME = 'none';
	const CUSTOM_THEME = 'custom';
	const MAX_TEMPORARY_HOURS = 720;

	const store = useMainStore();
	const themeStore = useThemeStore();
	const canEdit = computed(() => store.hasPermission(ADMIN_CONFIG_EDIT));
	const configFile = useConfigFile();
	const queryTab = String(useRoute().query.tab);
	const currentTab = ref(TABS.includes(queryTab) ? queryTab : 'general');

	function padStarters(list: string[] | null | undefined): string[] {
		const items = (list ?? []).slice(0, MAX_STARTERS);
		while (items.length < MAX_STARTERS) items.push('');
		return items;
	}

	function initialStartersMode(list: string[] | null | undefined): 'default' | 'custom' | 'disabled' {
		if (list == null) return 'default';
		return list.length === 0 ? 'disabled' : 'custom';
	}

	const form = reactive({
		provider_routing: {
			selector_enabled: store.base?.provider_routing.selector_enabled ?? false,
			allowed_providers: copyAllowlists(store.base?.provider_routing.allowed_providers),
		},
		default_model_id: store.base?.default_model_id ?? null,
		language: store.base?.default_language ?? 'en',
		default_theme: store.base?.default_theme ?? {theme: {}, light: {}, dark: {}},
		instance: {
			name: store.base?.instance.name ?? '',
			icon_id: store.base?.instance.icon_id ?? null,
		},
		registration: {
			enabled: store.base?.registration.enabled ?? false,
		},
		storage: {
			quota_mb: (store.base?.storage.quota_mb ?? null) as number | string | null,
		},
		attachments: {
			native_pdf: store.base?.attachments.native_pdf ?? false,
		},
		temporary_chats: {
			retention_hours: store.base?.temporary_chats.retention_hours ?? 24,
		},
		interactive_ui: {
			all_models: store.base?.interactive_ui?.all_models ?? false,
		},
		images: {
			enabled: store.base?.images.enabled ?? false,
		},
		default_starters_mode: initialStartersMode(store.base?.default_starters),
		default_starters: padStarters(store.base?.default_starters),
		title_generation: {
			enabled: store.base?.title_generation.enabled ?? false,
			model_id: store.base?.title_generation.model_id ?? null,
		},
		subagents: {
			max_concurrent: store.base?.subagents.max_concurrent ?? 4,
			max_per_turn: store.base?.subagents.max_per_turn ?? 8,
			default_model_id: store.base?.subagents.default_model_id ?? null,
			generate_titles: store.base?.subagents.generate_titles ?? false,
		},
	});

	function starterPlaceholder(index: number): string {
		if (form.default_starters_mode === 'default') {
			const key = DEFAULT_STARTER_KEYS[index];
			if (key) {
				const fallback = store.getTranslation(key);
				if (fallback !== key) return fallback;
			}
		}
		return store.getTranslation('settings.admin_config.default_starters_placeholder', {index: String(index + 1)});
	}

	let emptyStartersMode: 'default' | 'disabled' = 'disabled';

	function onStarterInput(index: number, value: string) {
		if (form.default_starters_mode !== 'custom') emptyStartersMode = form.default_starters_mode;
		form.default_starters[index] = value;
		const hasAny = form.default_starters.some(item => item.trim().length > 0);
		form.default_starters_mode = hasAny ? 'custom' : emptyStartersMode;
	}

	function disableDefaultStarters() {
		form.default_starters = padStarters([]);
		form.default_starters_mode = 'disabled';
	}

	function restoreDefaultStarters() {
		form.default_starters = padStarters([]);
		form.default_starters_mode = 'default';
	}

	function defaultStartersPayload(): string[] | null {
		if (form.default_starters_mode === 'default') return null;
		if (form.default_starters_mode === 'disabled') return [];
		return form.default_starters.map(item => item.trim()).filter(Boolean);
	}

	function defaultStartersInvalid(): boolean {
		if (form.default_starters_mode !== 'custom') return false;
		const normalized = form.default_starters.map(item => item.trim()).filter(Boolean);
		return normalized.length > MAX_STARTERS || normalized.some(item => item.length > MAX_STARTER_LEN);
	}

	function subagentLimitsInvalid(): boolean {
		const {max_concurrent, max_per_turn} = form.subagents;
		return !Number.isInteger(max_concurrent) || max_concurrent < 1 || max_concurrent > 16 || !Number.isInteger(max_per_turn) || max_per_turn < 1 || max_per_turn > 32;
	}

	function temporaryRetentionInvalid(): boolean {
		const hours = form.temporary_chats.retention_hours;
		return !Number.isInteger(hours) || hours < 1 || hours > MAX_TEMPORARY_HOURS;
	}

	const titleModel = ref<ModelList | null>(null);
	const titleModelReasons = computed(() => !!form.title_generation.model_id && !!titleModel.value?.capabilities.some(capability => capability.startsWith('REASONING')));

	const availableThemes = computed(() => themeStore.fetchedThemes.filter(theme => !theme.error));

	const selectedTheme = computed({
		get() {
			if (!hasThemeVars(form.default_theme)) return NO_THEME;
			return availableThemes.value.find(theme => isSameTheme(theme.preset.cssVars, form.default_theme))?.url ?? CUSTOM_THEME;
		},
		set(value: string) {
			if (value === NO_THEME) form.default_theme = {theme: {}, light: {}, dark: {}};
			const theme = availableThemes.value.find(item => item.url === value);
			if (theme) form.default_theme = theme.preset.cssVars;
		},
	});

	function quotaValue(value: number | string | null): number | null | undefined {
		if (value === null || String(value).trim() === '') return null;
		const quota = Number(value);
		return Number.isInteger(quota) && quota > 0 ? quota : undefined;
	}

	const settingsForm = useSettingsForm({
		value: () => form,
		restore: saved => Object.assign(form, saved),
		canEdit: () => canEdit.value,
		normalize: value => ({...value, storage: {quota_mb: quotaValue(value.storage.quota_mb)}}),
		validate: () => {
			if (quotaValue(form.storage.quota_mb) === undefined) return 'settings.admin_config.storage_quota_invalid';
			if (subagentLimitsInvalid()) return 'settings.admin_config.subagents_limits_invalid';
			if (temporaryRetentionInvalid()) return 'settings.admin_config.temporary_retention_invalid';
			if (defaultStartersInvalid()) return 'settings.admin_config.default_starters_invalid';
			return emptyAllowlistError(form.provider_routing.allowed_providers);
		},
		savedKey: 'settings.admin_config.save_success',
		errorKey: 'settings.admin_config.save_error',
		save: async () => {
			const accessChanged =
				store.base?.provider_routing.selector_enabled !== form.provider_routing.selector_enabled || store.base?.images.enabled !== form.images.enabled;
			form.storage.quota_mb = quotaValue(form.storage.quota_mb) ?? null;
			const starters = defaultStartersPayload();
			const {default_starters_mode: _mode, default_starters: _raw, ...payloadRest} = form;
			await patchAdminConfig({...payloadRest, default_starters: starters});
			form.default_starters = padStarters(starters);
			form.default_starters_mode = initialStartersMode(starters);
			emptyStartersMode = 'disabled';
			if (accessChanged && !imageAssignments.isDirty.value) await store.refreshUserAccess();
			if (store.base) {
				const {language, interactive_ui, default_starters_mode: _m, default_starters: _s, images: _i, ...rest} = form;
				Object.assign(store.base, JSON.parse(JSON.stringify(rest)), {
					default_language: language,
					default_starters: starters,
					interactive_ui: {...(store.base.interactive_ui ?? {provider_ids: [], model_ids: []}), all_models: interactive_ui.all_models},
				});
				await store.applyLanguage();
			}
			themeStore.setDefaultTheme(form.default_theme);
		},
	});

	const locked = (...keys: string[]) => !canEdit.value || settingsForm.saving || configFile.manages(...keys);

	const INTERACTIVE_UI_ASSIGNMENTS_PATH = '/api/v1/admin/config/interactive-ui/assignments';
	const interactiveAssignments = useAssignments({
		path: INTERACTIVE_UI_ASSIGNMENTS_PATH,
		standalone: true,
		saved: () => {
			if (!store.base) return;
			const targets = interactiveAssignments.data.value?.targets ?? [];
			store.base.interactive_ui = {
				...(store.base.interactive_ui ?? {all_models: form.interactive_ui.all_models}),
				provider_ids: targets.filter(target => target.kind === 'provider' && target.id).map(target => target.id!),
				model_ids: targets.filter(target => target.kind === 'model' && target.id).map(target => target.id!),
			};
		},
	});
	settingsForm.register(interactiveAssignments.part);

	const IMAGE_ASSIGNMENTS_PATH = '/api/v1/admin/config/images/assignments';
	const imageAssignments = useAssignments({
		path: IMAGE_ASSIGNMENTS_PATH,
		standalone: true,
		first: () => form.images.enabled && !store.base?.images.enabled,
		saved: () => store.refreshUserAccess(),
	});
	settingsForm.register(imageAssignments.part);

	function describeInteractiveTarget(target: AssignmentTarget): string {
		return store.getTranslation(
			target.kind === 'provider' ? 'settings.admin_config.interactive_ui_describe_provider' : 'settings.admin_config.interactive_ui_describe_model'
		);
	}

	onMounted(() => {
		themeStore.fetchAllThemes();
		void configFile.load();
		void interactiveAssignments.load(INTERACTIVE_UI_ASSIGNMENTS_PATH);
		void imageAssignments.load(IMAGE_ASSIGNMENTS_PATH);
	});

	return (
		<SettingsPage
			title={store.getTranslation('settings.tabs.admin_config')}
			description={store.getTranslation('settings.admin_config.description')}
			form={unref(settingsForm)}
		>
			<ShadTabs
				class='mb-5 w-full'
				modelValue={currentTab.value}
				onUpdateModelValue={($value: any) => {
					currentTab.value = $value;
				}}
			>
				<ShadTabsList>
					<Each of={each(TABS)} key={tab => tab}>
						{tab => (
							<ShadTabsTrigger value={tab()} testID={`config-tab-${tab()}`}>
								<Text class='shrink min-w-auto'>{store.getTranslation(`settings.admin_config.tabs.${tab()}`)}</Text>
							</ShadTabsTrigger>
						)}
					</Each>
				</ShadTabsList>
			</ShadTabs>
			<View class='block space-y-6' classList={{hidden: !(currentTab.value === 'general')}}>
				<View class='block rounded-lg border border-border bg-card p-6'>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.instance_name')}
						managed={configFile.manages('instance_name')}
						hint={store.getTranslation('settings.admin_config.instance_name_hint')}
						stacked
					>
						<ShadInput
							class='max-w-md'
							modelValue={form.instance.name}
							onUpdateModelValue={($value: any) => {
								form.instance.name = $value;
							}}
							maxlength={64}
							placeholder='OxideChat'
							disabled={locked('instance_name')}
							testID='config-instance-name'
						/>
					</SettingsRow>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.instance_icon')}
						managed={configFile.manages('instance_icon_id')}
						hint={store.getTranslation('settings.admin_config.instance_icon_hint')}
						stacked
					>
						<ImagePicker
							modelValue={form.instance.icon_id}
							onUpdateModelValue={($value: any) => {
								form.instance.icon_id = $value;
							}}
							valueMode='id'
							allowLink={false}
							disabled={locked('instance_icon_id')}
							title={store.getTranslation('settings.admin_config.instance_icon')}
							testId='config-instance-icon'
							fallbackSlot={() => <HtmlImg class='h-full w-full object-contain p-2' src='/light_transparent.svg' alt='' />}
						/>
					</SettingsRow>
					<SettingsRow
						label={store.getTranslation('settings.appearance.language')}
						managed={configFile.manages('language')}
						hint={store.getTranslation('settings.admin_config.language_hint')}
						stacked
					>
						<ShadSelect
							modelValue={form.language}
							onUpdateModelValue={($value: any) => {
								form.language = $value;
							}}
							disabled={locked('language')}
						>
							<ShadSelectTrigger testID='config-language'>
								<ShadSelectValue />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<ShadSelectItem value='en'>
									<Text>{store.getTranslation('settings.appearance.language_en')}</Text>
								</ShadSelectItem>
								<ShadSelectItem value='de'>
									<Text>{store.getTranslation('settings.appearance.language_de')}</Text>
								</ShadSelectItem>
							</ShadSelectContent>
						</ShadSelect>
					</SettingsRow>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.default_theme')}
						managed={configFile.manages('default_theme')}
						hint={store.getTranslation('settings.admin_config.default_theme_hint')}
						stacked
					>
						<ShadSelect
							modelValue={selectedTheme.value}
							onUpdateModelValue={($value: any) => {
								selectedTheme.value = $value;
							}}
							disabled={locked('default_theme')}
						>
							<ShadSelectTrigger testID='config-default-theme'>
								<ShadSelectValue />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<ShadSelectItem value={NO_THEME}>
									<Text>{store.getTranslation('settings.admin_config.default_theme_none')}</Text>
								</ShadSelectItem>
								<If when={selectedTheme.value === CUSTOM_THEME}>
									<ShadSelectItem value={CUSTOM_THEME}>
										<Text>{store.getTranslation('settings.admin_config.default_theme_custom')}</Text>
									</ShadSelectItem>
								</If>
								<Each of={each(availableThemes.value)} key={theme => theme.url}>
									{theme => (
										<ShadSelectItem value={theme().url}>
											<Text>{theme().name || store.getTranslation('settings.appearance.custom_theme')}</Text>
										</ShadSelectItem>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
					</SettingsRow>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.storage_quota')}
						managed={configFile.manages('storage_quota_mb')}
						hint={store.getTranslation('settings.admin_config.storage_quota_hint')}
					>
						<ShadInput
							class='w-40'
							modelValue={form.storage.quota_mb}
							onUpdateModelValue={($value: any) => {
								form.storage.quota_mb = $value === '' ? '' : Number($value);
							}}
							type='number'
							min='1'
							placeholder={store.getTranslation('settings.admin_config.storage_quota_unlimited')}
							disabled={locked('storage_quota_mb')}
							testID='config-storage-quota'
						/>
					</SettingsRow>
				</View>
			</View>
			<View class='block space-y-6' classList={{hidden: !(currentTab.value === 'chat')}}>
				<View class='block rounded-lg border border-border bg-card p-6'>
					<SettingsRow
						label={store.getTranslation('settings.admin.default_model')}
						managed={configFile.manages('default_model_id')}
						hint={store.getTranslation('settings.admin.default_model_hint')}
						stacked
					>
						<DefaultModelPicker
							modelValue={form.default_model_id}
							onUpdateModelValue={($value: any) => {
								form.default_model_id = $value;
							}}
							disabled={locked('default_model_id')}
							endpoint={adminModelsPath}
							selectedModelEndpoint={adminModelsPath}
							valueMode='uuid'
							placeholder={store.getTranslation('settings.teams.use_global_default')}
						/>
					</SettingsRow>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.native_pdf')}
						managed={configFile.manages('attachments_native_pdf')}
						hint={store.getTranslation('settings.admin_config.native_pdf_hint')}
					>
						<ShadSwitch
							modelValue={form.attachments.native_pdf}
							onUpdateModelValue={($value: any) => {
								form.attachments.native_pdf = $value;
							}}
							disabled={locked('attachments_native_pdf')}
							testID='config-native-pdf'
						/>
					</SettingsRow>
				</View>
				<View class='block rounded-lg border border-border bg-card p-6'>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.temporary_retention')}
						managed={configFile.manages('temporary_chat_retention_hours')}
						hint={store.getTranslation('settings.admin_config.temporary_retention_hint')}
					>
						<ShadInput
							class='w-24'
							modelValue={form.temporary_chats.retention_hours}
							onUpdateModelValue={($value: any) => {
								form.temporary_chats.retention_hours = $value === '' ? '' : Number($value);
							}}
							type='number'
							min='1'
							max={MAX_TEMPORARY_HOURS}
							accessibilityLabel={store.getTranslation('settings.admin_config.temporary_retention')}
							disabled={locked('temporary_chat_retention_hours')}
							testID='config-temporary-retention'
						/>
					</SettingsRow>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.temporary_never_store')}
						hint={store.getTranslation('settings.admin_config.temporary_never_store_hint')}
					>
						<View class='flex items-center gap-3'>
							<ShadBadge variant='secondary'>
								<Text class='shrink min-w-auto'>{store.getTranslation('common.coming_soon')}</Text>
							</ShadBadge>
							<ShadSwitch
								modelValue={false}
								disabled
								accessibilityLabel={store.getTranslation('settings.admin_config.temporary_never_store')}
								testID='config-temporary-never-store'
							/>
						</View>
					</SettingsRow>
				</View>
				<View class='block rounded-lg border border-border bg-card p-6'>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.title_generation')}
						managed={configFile.manages('title_generation_enabled')}
						hint={store.getTranslation('settings.admin_config.title_generation_hint')}
					>
						<ShadSwitch
							modelValue={form.title_generation.enabled}
							onUpdateModelValue={($value: any) => {
								form.title_generation.enabled = $value;
							}}
							disabled={locked('title_generation_enabled')}
							testID='config-title-generation'
						/>
					</SettingsRow>
					<If when={form.title_generation.enabled}>
						<SettingsRow
							label={store.getTranslation('settings.admin_config.title_model')}
							managed={configFile.manages('title_model_id')}
							hint={store.getTranslation('settings.admin_config.title_model_hint')}
							stacked
						>
							<DefaultModelPicker
								modelValue={form.title_generation.model_id}
								onUpdateModelValue={($value: any) => {
									form.title_generation.model_id = $value;
								}}
								disabled={locked('title_model_id')}
								endpoint={adminModelsPath}
								selectedModelEndpoint={adminModelsPath}
								valueMode='uuid'
								placeholder={store.getTranslation('settings.admin_config.title_model_chat')}
								params={{output_only: 'text'}}
								onSelected={($event: any) => {
									titleModel.value = $event;
								}}
							/>
							<If when={titleModelReasons.value}>
								<View
									class='mt-2 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground'
									role='alert'
									testID='config-title-model-reasoning-warning'
								>
									<AlertTriangle class='mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive' />
									<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.title_model_reasoning_warning')}</Text>
								</View>
							</If>
						</SettingsRow>
					</If>
				</View>
				<View class='block rounded-lg border border-border bg-card p-6'>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.subagents_limits')}
						managed={configFile.manages('subagents_max_concurrent', 'subagents_max_per_turn')}
						hint={store.getTranslation('settings.admin_config.subagents_limits_hint')}
					>
						<View class='flex items-center gap-2'>
							<ShadInput
								class='w-20'
								modelValue={form.subagents.max_concurrent}
								onUpdateModelValue={($value: any) => {
									form.subagents.max_concurrent = $value === '' ? '' : Number($value);
								}}
								type='number'
								min='1'
								max='16'
								accessibilityLabel={store.getTranslation('settings.admin_config.subagents_max_concurrent')}
								accessibilityHint={store.getTranslation('settings.admin_config.subagents_max_concurrent')}
								disabled={locked('subagents_max_concurrent')}
								testID='config-subagents-concurrent'
							/>
							<ShadInput
								class='w-20'
								modelValue={form.subagents.max_per_turn}
								onUpdateModelValue={($value: any) => {
									form.subagents.max_per_turn = $value === '' ? '' : Number($value);
								}}
								type='number'
								min='1'
								max='32'
								accessibilityLabel={store.getTranslation('settings.admin_config.subagents_max_per_turn')}
								accessibilityHint={store.getTranslation('settings.admin_config.subagents_max_per_turn')}
								disabled={locked('subagents_max_per_turn')}
								testID='config-subagents-per-turn'
							/>
						</View>
					</SettingsRow>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.subagents_model')}
						managed={configFile.manages('subagents_default_model_id')}
						hint={store.getTranslation('settings.admin_config.subagents_model_hint')}
						stacked
					>
						<DefaultModelPicker
							modelValue={form.subagents.default_model_id}
							onUpdateModelValue={($value: any) => {
								form.subagents.default_model_id = $value;
							}}
							disabled={locked('subagents_default_model_id')}
							endpoint={adminModelsPath}
							selectedModelEndpoint={adminModelsPath}
							valueMode='uuid'
							placeholder={store.getTranslation('settings.admin_config.subagents_model_chat')}
							params={{type: 'chat'}}
						/>
					</SettingsRow>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.subagents_titles')}
						managed={configFile.manages('subagents_generate_titles')}
						hint={store.getTranslation('settings.admin_config.subagents_titles_hint')}
					>
						<ShadSwitch
							modelValue={form.subagents.generate_titles}
							onUpdateModelValue={($value: any) => {
								form.subagents.generate_titles = $value;
							}}
							disabled={locked('subagents_generate_titles')}
							testID='config-subagents-titles'
						/>
					</SettingsRow>
				</View>
				<View class='block rounded-lg border border-border bg-card p-6' testID='config-default-starters'>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.default_starters')}
						managed={configFile.manages('default_starters')}
						hint={store.getTranslation('settings.admin_config.default_starters_hint')}
						stacked
					>
						<View class='block space-y-2.5 max-w-xl'>
							<View class='flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground'>
								<If
									when={form.default_starters_mode === 'default'}
									else={
										<If when={form.default_starters_mode === 'disabled'} else={<View class='shrink min-w-auto block' />}>
											<Text class='shrink min-w-auto' testID='config-default-starters-status'>
												{store.getTranslation('settings.admin_config.default_starters_disabled_state')}
											</Text>
										</If>
									}
								>
									<Text class='shrink min-w-auto' testID='config-default-starters-status'>
										{store.getTranslation('settings.admin_config.default_starters_using_defaults')}
									</Text>
								</If>
								<If when={canEdit.value && !configFile.manages('default_starters')}>
									<View class='shrink min-w-auto flex items-center gap-2'>
										<ShadButton
											type='button'
											size='sm'
											variant='outline'
											disabled={unref(settingsForm).saving || form.default_starters_mode === 'disabled'}
											testID='config-default-starters-disable'
											onClick={disableDefaultStarters}
										>
											<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_config.default_starters_disable')}</Text>
										</ShadButton>
										<ShadButton
											type='button'
											size='sm'
											variant='ghost'
											disabled={unref(settingsForm).saving || form.default_starters_mode === 'default'}
											testID='config-default-starters-restore'
											onClick={restoreDefaultStarters}
										>
											<Text class='shrink min-w-auto'>
												{store.getTranslation(
													form.default_starters_mode === 'disabled'
														? 'settings.admin_config.default_starters_enable'
														: 'settings.admin_config.default_starters_restore'
												)}
											</Text>
										</ShadButton>
									</View>
								</If>
							</View>
							<View class='block space-y-2'>
								<Each of={each(form.default_starters)} key={(_, index) => index}>
									{(_, index) => (
										<ShadInput
											modelValue={form.default_starters[index()]}
											testID={`config-default-starter-${index()}`}
											placeholder={starterPlaceholder(index())}
											maxlength='300'
											disabled={locked('default_starters')}
											onUpdateModelValue={($event: any) => {
												onStarterInput(index(), String($event));
											}}
										/>
									)}
								</Each>
							</View>
						</View>
					</SettingsRow>
				</View>
				<View class='block rounded-lg border border-border bg-card p-6'>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.interactive_ui')}
						managed={configFile.manages('interactive_ui_all_models')}
						hint={store.getTranslation('settings.admin_config.interactive_ui_hint')}
					>
						<ShadSwitch
							modelValue={form.interactive_ui.all_models}
							onUpdateModelValue={($value: any) => {
								form.interactive_ui.all_models = $value;
							}}
							disabled={locked('interactive_ui_all_models')}
							testID='config-interactive-ui-all'
						/>
					</SettingsRow>
					<If when={!form.interactive_ui.all_models}>
						<SettingsRow
							label={store.getTranslation('settings.admin_config.interactive_ui_targets')}
							managed={configFile.manages('interactive_ui_providers', 'interactive_ui_models')}
							hint={store.getTranslation('settings.admin_config.interactive_ui_targets_hint')}
							stacked
						>
							<If when={unref(interactiveAssignments).data.value}>
								<SettingsAssignmentPicker
									context='interactive_ui'
									kinds={unref(interactiveAssignments).data.value.kinds}
									modelValue={unref(interactiveAssignments).targets.value}
									disabled={locked('interactive_ui_providers', 'interactive_ui_models')}
									describe={describeInteractiveTarget}
									emptyHint={store.getTranslation('settings.admin_config.interactive_ui_empty')}
									testId='config-interactive-ui-targets'
									onUpdateModelValue={unref(interactiveAssignments).stage}
								/>
							</If>
						</SettingsRow>
					</If>
				</View>
			</View>
			<View class='block' classList={{hidden: !(currentTab.value === 'images')}}>
				<View class='block rounded-lg border border-border bg-card p-6'>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.images_enabled')}
						managed={configFile.manages('images_enabled')}
						hint={store.getTranslation('settings.admin_config.images_enabled_hint')}
					>
						<ShadSwitch
							modelValue={form.images.enabled}
							onUpdateModelValue={($value: any) => {
								form.images.enabled = $value;
							}}
							disabled={locked('images_enabled')}
							testID='config-images'
						/>
					</SettingsRow>
					<If when={form.images.enabled}>
						<SettingsRow
							label={store.getTranslation('settings.admin_config.images_access')}
							managed={configFile.manages('image_access')}
							hint={store.getTranslation('settings.admin_config.images_access_hint')}
							stacked
						>
							<If when={unref(imageAssignments).data.value}>
								<SettingsAssignmentPicker
									context='images'
									kinds={unref(imageAssignments).data.value.kinds}
									modelValue={unref(imageAssignments).targets.value}
									disabled={locked('image_access')}
									describe={() => store.getTranslation('settings.admin_config.images_access_describe')}
									emptyHint={store.getTranslation('settings.admin_config.images_access_empty')}
									testId='config-images-targets'
									onUpdateModelValue={unref(imageAssignments).stage}
								/>
							</If>
						</SettingsRow>
					</If>
				</View>
			</View>
			<View class='block space-y-6' classList={{hidden: !(currentTab.value === 'providers')}}>
				<View class='block rounded-lg border border-border bg-card p-6'>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.provider_selector.label')}
						managed={configFile.manages('enable_provider_selector')}
						hint={store.getTranslation('settings.admin_config.provider_selector.hint')}
					>
						<ShadSwitch
							modelValue={form.provider_routing.selector_enabled}
							onUpdateModelValue={($value: any) => {
								form.provider_routing.selector_enabled = $value;
							}}
							disabled={locked('enable_provider_selector')}
							testID='config-provider-selector'
						/>
					</SettingsRow>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.allowed_providers.label')}
						managed={configFile.manages('allowed_upstream_providers')}
						hint={store.getTranslation('settings.admin_config.allowed_providers.hint')}
						stacked
					>
						<ProviderAllowlistEditor
							modelValue={form.provider_routing.allowed_providers}
							onUpdateModelValue={($value: any) => {
								form.provider_routing.allowed_providers = $value;
							}}
							disabled={locked('allowed_upstream_providers')}
							canSync={canEdit.value}
							testId='config-allowed-providers'
						/>
					</SettingsRow>
				</View>
			</View>
			<View class='block' classList={{hidden: !(currentTab.value === 'sign_in')}}>
				<View class='block rounded-lg border border-border bg-card p-6'>
					<SettingsRow
						label={store.getTranslation('settings.admin_config.registration')}
						managed={configFile.manages('registration_enabled')}
						hint={store.getTranslation('settings.admin_config.registration_hint')}
					>
						<ShadSwitch
							modelValue={form.registration.enabled}
							onUpdateModelValue={($value: any) => {
								form.registration.enabled = $value;
							}}
							disabled={locked('registration_enabled')}
							testID='config-registration'
						/>
					</SettingsRow>
				</View>
				<SettingsOAuthProvidersCard />
			</View>
		</SettingsPage>
	);
}
