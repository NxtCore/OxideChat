<template>
	<SettingsPage :title="store.getTranslation('settings.tabs.admin_config')" :description="store.getTranslation('settings.admin_config.description')" :form="settingsForm">
		<ShadTabs v-model="currentTab" class="mb-5 w-full">
			<ShadTabsList>
				<ShadTabsTrigger v-for="tab in TABS" :key="tab" :value="tab" :data-testid="`config-tab-${tab}`">{{ store.getTranslation(`settings.admin_config.tabs.${tab}`) }}</ShadTabsTrigger>
			</ShadTabsList>
		</ShadTabs>

		<div v-show="currentTab === 'general'" class="space-y-6">
			<div class="rounded-lg border border-border bg-card p-6">
				<SettingsRow :label="store.getTranslation('settings.admin_config.instance_name')" :hint="store.getTranslation('settings.admin_config.instance_name_hint')" stacked>
					<ShadInput v-model="form.instance.name" :maxlength="64" placeholder="OxideChat" class="max-w-md" :disabled="!canEdit || settingsForm.saving" data-testid="config-instance-name" />
				</SettingsRow>

				<SettingsRow :label="store.getTranslation('settings.admin_config.instance_icon')" :hint="store.getTranslation('settings.admin_config.instance_icon_hint')" stacked>
					<ImagePicker
						v-model="form.instance.icon_id"
						value-mode="id"
						:allow-link="false"
						:disabled="!canEdit || settingsForm.saving"
						:title="store.getTranslation('settings.admin_config.instance_icon')"
						test-id="config-instance-icon"
					>
						<template #fallback><img src="/light_transparent.svg" alt="" class="h-full w-full object-contain p-2" /></template>
					</ImagePicker>
				</SettingsRow>

				<SettingsRow :label="store.getTranslation('settings.appearance.language')" :hint="store.getTranslation('settings.admin_config.language_hint')" stacked>
					<ShadSelect v-model="form.language" :disabled="!canEdit || settingsForm.saving">
						<ShadSelectTrigger data-testid="config-language">
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem value="en">{{ store.getTranslation('settings.appearance.language_en') }}</ShadSelectItem>
							<ShadSelectItem value="de">{{ store.getTranslation('settings.appearance.language_de') }}</ShadSelectItem>
						</ShadSelectContent>
					</ShadSelect>
				</SettingsRow>

				<SettingsRow :label="store.getTranslation('settings.admin_config.default_theme')" :hint="store.getTranslation('settings.admin_config.default_theme_hint')" stacked>
					<ShadSelect v-model="selectedTheme" :disabled="!canEdit || settingsForm.saving">
						<ShadSelectTrigger data-testid="config-default-theme">
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem :value="NO_THEME">{{ store.getTranslation('settings.admin_config.default_theme_none') }}</ShadSelectItem>
							<ShadSelectItem v-if="selectedTheme === CUSTOM_THEME" :value="CUSTOM_THEME">{{ store.getTranslation('settings.admin_config.default_theme_custom') }}</ShadSelectItem>
							<ShadSelectItem v-for="theme in availableThemes" :key="theme.url" :value="theme.url">{{ theme.name || store.getTranslation('settings.appearance.custom_theme') }}</ShadSelectItem>
						</ShadSelectContent>
					</ShadSelect>
				</SettingsRow>

				<SettingsRow :label="store.getTranslation('settings.admin_config.storage_quota')" :hint="store.getTranslation('settings.admin_config.storage_quota_hint')">
					<ShadInput
						v-model.number="form.storage.quota_mb"
						type="number"
						min="1"
						class="w-40"
						:placeholder="store.getTranslation('settings.admin_config.storage_quota_unlimited')"
						:disabled="!canEdit || settingsForm.saving"
						data-testid="config-storage-quota"
					/>
				</SettingsRow>
			</div>
		</div>

		<div v-show="currentTab === 'chat'" class="space-y-6">
			<div class="rounded-lg border border-border bg-card p-6">
				<SettingsRow :label="store.getTranslation('settings.admin.default_model')" :hint="store.getTranslation('settings.admin.default_model_hint')" stacked>
					<DefaultModelPicker
						v-model="form.default_model_id"
						:disabled="!canEdit || settingsForm.saving"
						:endpoint="adminModelsPath"
						:selected-model-endpoint="adminModelsPath"
						value-mode="uuid"
						:placeholder="store.getTranslation('settings.teams.use_global_default')"
					/>
				</SettingsRow>

				<SettingsRow :label="store.getTranslation('settings.admin_config.native_pdf')" :hint="store.getTranslation('settings.admin_config.native_pdf_hint')">
					<ShadSwitch v-model="form.attachments.native_pdf" :disabled="!canEdit || settingsForm.saving" data-testid="config-native-pdf" />
				</SettingsRow>
			</div>

			<div class="rounded-lg border border-border bg-card p-6">
				<SettingsRow :label="store.getTranslation('settings.admin_config.temporary_retention')" :hint="store.getTranslation('settings.admin_config.temporary_retention_hint')">
					<ShadInput
						v-model.number="form.temporary_chats.retention_hours"
						type="number"
						min="1"
						:max="MAX_TEMPORARY_HOURS"
						class="w-24"
						:aria-label="store.getTranslation('settings.admin_config.temporary_retention')"
						:disabled="!canEdit || settingsForm.saving"
						data-testid="config-temporary-retention"
					/>
				</SettingsRow>

				<SettingsRow :label="store.getTranslation('settings.admin_config.temporary_never_store')" :hint="store.getTranslation('settings.admin_config.temporary_never_store_hint')">
					<div class="flex items-center gap-3">
						<ShadBadge variant="secondary">{{ store.getTranslation('common.coming_soon') }}</ShadBadge>
						<ShadSwitch :model-value="false" disabled :aria-label="store.getTranslation('settings.admin_config.temporary_never_store')" data-testid="config-temporary-never-store" />
					</div>
				</SettingsRow>
			</div>

			<div class="rounded-lg border border-border bg-card p-6">
				<SettingsRow :label="store.getTranslation('settings.admin_config.title_generation')" :hint="store.getTranslation('settings.admin_config.title_generation_hint')">
					<ShadSwitch v-model="form.title_generation.enabled" :disabled="!canEdit || settingsForm.saving" data-testid="config-title-generation" />
				</SettingsRow>

				<SettingsRow
					v-if="form.title_generation.enabled"
					:label="store.getTranslation('settings.admin_config.title_model')"
					:hint="store.getTranslation('settings.admin_config.title_model_hint')"
					stacked
				>
					<DefaultModelPicker
						v-model="form.title_generation.model_id"
						:disabled="!canEdit || settingsForm.saving"
						:endpoint="adminModelsPath"
						:selected-model-endpoint="adminModelsPath"
						value-mode="uuid"
						:placeholder="store.getTranslation('settings.admin_config.title_model_chat')"
						:params="{output_only: 'text'}"
						@selected="titleModel = $event"
					/>
					<div v-if="titleModelReasons" class="mt-2 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground" role="alert" data-testid="config-title-model-reasoning-warning">
						<AlertTriangle class="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
						<span>{{ store.getTranslation('settings.admin_config.title_model_reasoning_warning') }}</span>
					</div>
				</SettingsRow>
			</div>

			<div class="rounded-lg border border-border bg-card p-6">
				<SettingsRow :label="store.getTranslation('settings.admin_config.subagents_limits')" :hint="store.getTranslation('settings.admin_config.subagents_limits_hint')">
					<div class="flex items-center gap-2">
						<ShadInput
							v-model.number="form.subagents.max_concurrent"
							type="number"
							min="1"
							max="16"
							class="w-20"
							:aria-label="store.getTranslation('settings.admin_config.subagents_max_concurrent')"
							:title="store.getTranslation('settings.admin_config.subagents_max_concurrent')"
							:disabled="!canEdit || settingsForm.saving"
							data-testid="config-subagents-concurrent"
						/>
						<ShadInput
							v-model.number="form.subagents.max_per_turn"
							type="number"
							min="1"
							max="32"
							class="w-20"
							:aria-label="store.getTranslation('settings.admin_config.subagents_max_per_turn')"
							:title="store.getTranslation('settings.admin_config.subagents_max_per_turn')"
							:disabled="!canEdit || settingsForm.saving"
							data-testid="config-subagents-per-turn"
						/>
					</div>
				</SettingsRow>

				<SettingsRow :label="store.getTranslation('settings.admin_config.subagents_model')" :hint="store.getTranslation('settings.admin_config.subagents_model_hint')" stacked>
					<DefaultModelPicker
						v-model="form.subagents.default_model_id"
						:disabled="!canEdit || settingsForm.saving"
						:endpoint="adminModelsPath"
						:selected-model-endpoint="adminModelsPath"
						value-mode="uuid"
						:placeholder="store.getTranslation('settings.admin_config.subagents_model_chat')"
						:params="{type: 'chat'}"
					/>
				</SettingsRow>

				<SettingsRow :label="store.getTranslation('settings.admin_config.subagents_titles')" :hint="store.getTranslation('settings.admin_config.subagents_titles_hint')">
					<ShadSwitch v-model="form.subagents.generate_titles" :disabled="!canEdit || settingsForm.saving" data-testid="config-subagents-titles" />
				</SettingsRow>
			</div>

			<div class="rounded-lg border border-border bg-card p-6" data-testid="config-default-starters">
				<SettingsRow :label="store.getTranslation('settings.admin_config.default_starters')" :hint="store.getTranslation('settings.admin_config.default_starters_hint')" stacked>
					<div class="space-y-2.5 max-w-xl">
						<div class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
							<span v-if="form.default_starters_mode === 'default'" data-testid="config-default-starters-status">
								{{ store.getTranslation('settings.admin_config.default_starters_using_defaults') }}
							</span>
							<span v-else-if="form.default_starters_mode === 'disabled'" data-testid="config-default-starters-status">
								{{ store.getTranslation('settings.admin_config.default_starters_disabled_state') }}
							</span>
							<span v-else />
							<div v-if="canEdit" class="flex items-center gap-2">
								<ShadButton
									type="button"
									size="sm"
									variant="outline"
									:disabled="settingsForm.saving || form.default_starters_mode === 'disabled'"
									data-testid="config-default-starters-disable"
									@click="disableDefaultStarters"
								>
									{{ store.getTranslation('settings.admin_config.default_starters_disable') }}
								</ShadButton>
								<ShadButton
									type="button"
									size="sm"
									variant="ghost"
									:disabled="settingsForm.saving || form.default_starters_mode === 'default'"
									data-testid="config-default-starters-restore"
									@click="restoreDefaultStarters"
								>
									{{ store.getTranslation(form.default_starters_mode === 'disabled' ? 'settings.admin_config.default_starters_enable' : 'settings.admin_config.default_starters_restore') }}
								</ShadButton>
							</div>
						</div>
						<div class="space-y-2">
							<ShadInput
								v-for="(_, index) in form.default_starters"
								:key="index"
								:model-value="form.default_starters[index]"
								:data-testid="`config-default-starter-${index}`"
								:placeholder="starterPlaceholder(index)"
								maxlength="300"
								:disabled="!canEdit || settingsForm.saving"
								@update:model-value="onStarterInput(index, String($event))"
							/>
						</div>
					</div>
				</SettingsRow>
			</div>

			<div class="rounded-lg border border-border bg-card p-6">
				<SettingsRow :label="store.getTranslation('settings.admin_config.interactive_ui')" :hint="store.getTranslation('settings.admin_config.interactive_ui_hint')">
					<ShadSwitch v-model="form.interactive_ui.all_models" :disabled="!canEdit || settingsForm.saving" data-testid="config-interactive-ui-all" />
				</SettingsRow>

				<SettingsRow
					v-if="!form.interactive_ui.all_models"
					:label="store.getTranslation('settings.admin_config.interactive_ui_targets')"
					:hint="store.getTranslation('settings.admin_config.interactive_ui_targets_hint')"
					stacked
				>
					<SettingsAssignmentPicker
						v-if="interactiveAssignments.data.value"
						context="interactive_ui"
						:kinds="interactiveAssignments.data.value.kinds"
						:model-value="interactiveAssignments.targets.value"
						:disabled="!canEdit || settingsForm.saving"
						:describe="describeInteractiveTarget"
						:empty-hint="store.getTranslation('settings.admin_config.interactive_ui_empty')"
						test-id="config-interactive-ui-targets"
						@update:model-value="interactiveAssignments.stage"
					/>
				</SettingsRow>
			</div>
		</div>

		<div v-show="currentTab === 'images'">
			<div class="rounded-lg border border-border bg-card p-6">
				<SettingsRow :label="store.getTranslation('settings.admin_config.images_enabled')" :hint="store.getTranslation('settings.admin_config.images_enabled_hint')">
					<ShadSwitch v-model="form.images.enabled" :disabled="!canEdit || settingsForm.saving" data-testid="config-images" />
				</SettingsRow>

				<SettingsRow
					v-if="form.images.enabled"
					:label="store.getTranslation('settings.admin_config.images_access')"
					:hint="store.getTranslation('settings.admin_config.images_access_hint')"
					stacked
				>
					<SettingsAssignmentPicker
						v-if="imageAssignments.data.value"
						context="images"
						:kinds="imageAssignments.data.value.kinds"
						:model-value="imageAssignments.targets.value"
						:disabled="!canEdit || settingsForm.saving"
						:describe="() => store.getTranslation('settings.admin_config.images_access_describe')"
						:empty-hint="store.getTranslation('settings.admin_config.images_access_empty')"
						test-id="config-images-targets"
						@update:model-value="imageAssignments.stage"
					/>
				</SettingsRow>
			</div>
		</div>

		<div v-show="currentTab === 'providers'" class="space-y-6">
			<div class="rounded-lg border border-border bg-card p-6">
				<SettingsRow :label="store.getTranslation('settings.admin_config.provider_selector.label')" :hint="store.getTranslation('settings.admin_config.provider_selector.hint')">
					<ShadSwitch v-model="form.provider_routing.selector_enabled" :disabled="!canEdit || settingsForm.saving" data-testid="config-provider-selector" />
				</SettingsRow>

				<SettingsRow :label="store.getTranslation('settings.admin_config.allowed_providers.label')" :hint="store.getTranslation('settings.admin_config.allowed_providers.hint')" stacked>
					<ProviderAllowlistEditor v-model="form.provider_routing.allowed_providers" :disabled="!canEdit || settingsForm.saving" :can-sync="canEdit" test-id="config-allowed-providers" />
				</SettingsRow>
			</div>
		</div>

		<div v-show="currentTab === 'sign_in'">
			<div class="rounded-lg border border-border bg-card p-6">
				<SettingsRow :label="store.getTranslation('settings.admin_config.registration')" :hint="store.getTranslation('settings.admin_config.registration_hint')">
					<ShadSwitch v-model="form.registration.enabled" :disabled="!canEdit || settingsForm.saving" data-testid="config-registration" />
				</SettingsRow>
			</div>

			<SettingsOAuthProvidersCard />
		</div>
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.admin_config', titleFallback: 'Configuration'});

import {ADMIN_CONFIG_EDIT} from '~/types/generated/permissions';
import {computed, onMounted, reactive, ref} from 'vue';
import {useMainStore} from '@/stores';
import {useThemeStore} from '~/stores/theme';
import {hasThemeVars, isSameTheme} from '~/lib/theme-utils';
import {DEFAULT_STARTER_KEYS, MAX_STARTERS, MAX_STARTER_LEN} from '~/utils/starters';
import DefaultModelPicker from '~/components/settings/DefaultModelPicker.vue';
import ProviderAllowlistEditor from '~/components/settings/ProviderAllowlistEditor.vue';
import {AlertTriangle} from 'lucide-vue-next';
import type {ModelList} from '~/types/chat';
import type {AssignmentTarget} from '~/types/assignments';

const TABS = ['general', 'chat', 'images', 'providers', 'sign_in'];
const NO_THEME = 'none';
const CUSTOM_THEME = 'custom';
const MAX_TEMPORARY_HOURS = 720;

const store = useMainStore();
const themeStore = useThemeStore();
const canEdit = computed(() => store.hasPermission(ADMIN_CONFIG_EDIT));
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
		enabled: store.base?.registration.enabled ?? true,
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
		const accessChanged = store.base?.provider_routing.selector_enabled !== form.provider_routing.selector_enabled || store.base?.images.enabled !== form.images.enabled;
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
		target.kind === 'provider' ? 'settings.admin_config.interactive_ui_describe_provider' : 'settings.admin_config.interactive_ui_describe_model',
	);
}

onMounted(() => {
	themeStore.fetchAllThemes();
	void interactiveAssignments.load(INTERACTIVE_UI_ASSIGNMENTS_PATH);
	void imageAssignments.load(IMAGE_ASSIGNMENTS_PATH);
});
</script>
