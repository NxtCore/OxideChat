import {View, Text} from 'nsh';
import {unref, Dynamic, each} from '../../../lib/vue';
import {DisabledArea, HtmlImg} from '../../../ui/html';
import SettingsPage from '../SettingsPage';
import SettingsDetailSkeleton from '../DetailSkeleton';
import SettingsPresetsGeneralTab from './GeneralTab';
import SettingsPresetsLevelsTab from './LevelsTab';
import SettingsArenasModelsTab from '../arenas/ModelsTab';
import SettingsArenasResultsTab from '../arenas/ResultsTab';
import SettingsConfigFileNotice from '../ConfigFileNotice';
import SettingsAssignmentPicker from '../AssignmentPicker';
import SettingsModelsPromptTab from '../models/PromptTab';
import SettingsModelsParametersTab from '../models/ParametersTab';
import SettingsPresetsToolsTab from './ToolsTab';
import SettingsPresetsKnowledgeTab from './KnowledgeTab';
import SettingsPresetsStartersTab from './StartersTab';
import SettingsPresetsDeleteDialog from './DeleteDialog';
import {ShadButton, ShadTabs, ShadTabsList, ShadTabsTrigger, ShadLabel, ShadSwitch} from '../../../ui';
import {AlertTriangle, ArrowLeft, Building2, Globe, Info, Swords, Trash2, User, Wand2} from '../../../lib/icons';
import {ADMIN_USERS_VIEW} from '../../../../legacy/types/generated/permissions';
import {useMainStore} from '../../../stores';
import {usePresetStore} from '../../../stores/presetStore';
import type {AssignmentOption, AssignmentTarget} from '../../../../legacy/types/assignments';
import type {ModelList} from '../../../../legacy/types/chat';
import type {PresetLevel, PresetResponse, PresetUnavailable, SavePresetRequest} from '../../../../legacy/types/presets';
import type {LevelRow} from '../../../../legacy/utils/presets';
import {MAX_STARTERS} from '../../../../legacy/utils/starters';
import type {SlugStatus} from './GeneralTab';
import {useRoute, useRouter} from '../../../lib/nuxt';
import {computed, ref, reactive, onBeforeUnmount, onMounted} from '../../../lib/vue';
import {useAssignments} from '../../../composables/useAssignments';
import {presetKey, isValidPresetSlug, MIN_PRESET_LEVELS, isValidLevelKey, MAX_PRESET_LEVELS, levelRow, presetToRequest, slugify} from '../../../../legacy/utils/presets';
import {useSettingsForm} from '../../../composables/useSettingsForm';
import {adminUsers} from '../../../composables/api/users';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsPresetsEditor(
	props: {
		/** Edits an arena: a blind test of 2 to 5 models instead of a preset. */
		arena?: boolean;
	} & ComponentProps
) {
	const store = useMainStore();
	const presetStore = usePresetStore();
	const route = useRoute();
	const router = useRouter();

	const t = (key: string, args?: Record<string, string>) => store.getTranslation(`presets.editor.${key}`, args);

	const PRESET_TABS = ['general', 'levels', 'sharing', 'instructions', 'parameters', 'tools', 'knowledge', 'starters'] as const;
	const ARENA_TABS = ['general', 'models', 'options', 'sharing', 'instructions', 'parameters', 'results'] as const;
	const ARENA_OPTIONS = ['stream_responses', 'show_reasoning'] as const;
	const arena = props.arena;
	const basePath = arena ? '/settings/arenas' : '/settings/presets';
	const SCOPE_ICONS: Record<string, unknown> = {user: User, team: Building2, everyone: Globe};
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

	const presetId = route.params.id as string;
	const isNew = presetId === 'new';
	const tabs = computed(() =>
		arena && !isNew ? ARENA_TABS : arena ? ARENA_TABS.filter(tab => tab !== 'results') : PRESET_TABS.filter(tab => tab !== 'knowledge' || store.base?.rag?.enabled)
	);
	const preset = ref<PresetResponse | null>(null);
	const loading = ref(!isNew);
	const notFound = ref(false);
	const currentTab = ref<(typeof PRESET_TABS)[number] | (typeof ARENA_TABS)[number]>('general');
	const deleteOpen = ref(false);
	const baseModel = ref<ModelList | null>(null);
	const baseModelKey = ref<string | null>(null);
	const slugTouched = ref(!isNew);
	const slugStatus = ref<SlugStatus>('idle');

	const form = reactive({
		name: '',
		slug: '',
		description: '',
		icon: '' as string | null,
		is_enabled: true,
		base_model_id: '',
		system_prompt: '',
		prompt_visible: true,
		subagent: false,
		sampling: Object.fromEntries(samplingKeys.map(key => [key, null])) as Record<(typeof samplingKeys)[number], any>,
		reasoning_effort: null as string | null,
		reasoning_budget_tokens: null as number | null,
		tool_ids: [] as string[],
		knowledge_base_ids: [] as string[],
		tools_locked: false,
		starters: ['', '', '', ''] as string[],
		levels: [] as LevelRow[],
		default_level: null as string | null,
		arena: {stream_responses: true, show_reasoning: false},
	});

	const {
		data: storedAssignment,
		targets: stagedAssignment,
		load: loadAssignment,
		stage: stageAssignment,
		part: assignmentPart,
	} = useAssignments({first: () => stagedAssignment.value.every(target => target.owner)});
	const newAssignment = ref<AssignmentTarget[]>([]);
	const scopeTarget = computed<AssignmentTarget[]>(() => {
		const current = preset.value;
		if (!current) return [];
		if (current.scope === 'team' && current.team) return [{kind: 'team', id: current.team.id, label: current.team.name, inherited: false, owner: true, role: null}];
		if (current.scope === 'installation') return [{kind: 'everyone', id: null, label: '', inherited: false, owner: true, role: null}];
		return [{kind: 'user', id: null, label: store.getTranslation('presets.scope.personal'), inherited: false, owner: true, role: null}];
	});
	const draftAssignment = computed<AssignmentTarget[]>(() =>
		newAssignment.value.map(target => ({
			...(assignmentOptions.value.find(option => option.kind === target.kind && (target.kind !== 'team' || option.id === target.id)) ?? target),
			inherited: false,
			owner: true,
			role: null,
		}))
	);
	const assignment = computed(() => (isNew ? draftAssignment.value : storedAssignment.value ? stagedAssignment.value : scopeTarget.value));
	const sharedWith = computed(() => assignment.value.find(target => target.owner) ?? null);
	const shareCount = computed(() => assignment.value.filter(target => !target.owner).length);
	const shareUsers = ref<AssignmentOption[]>([]);
	const shareOptions = computed<AssignmentOption[]>(() => {
		const scopes = presetStore.scopes;
		if (!scopes) return [];
		return [
			...(scopes.installation ? [{kind: 'everyone' as const, id: null, label: ''}] : []),
			...scopes.teams.map(team => ({kind: 'team' as const, id: team.id, label: team.name})),
			...shareUsers.value,
		];
	});
	const assignmentPath = `/api/v1/presets/${presetId}/assignments`;
	const assignmentOptions = computed<AssignmentOption[]>(() => {
		const scopes = presetStore.scopes;
		if (!scopes) return [];
		return [
			...(scopes.personal && !arena ? [{kind: 'user' as const, id: store.auth.user?.id ?? null, label: store.getTranslation('presets.scope.personal')}] : []),
			...scopes.teams.map(team => ({kind: 'team' as const, id: team.id, label: team.name})),
			...(scopes.installation ? [{kind: 'everyone' as const, id: null, label: ''}] : []),
		];
	});
	const canEdit = computed(() => (isNew ? assignmentOptions.value.length > 0 : !!preset.value?.can_edit));
	const canManage = computed(() => isNew || !!preset.value?.can_manage);
	const usersNeedView = computed(() => !isNew && canManage.value && !!presetStore.scopes?.installation && !store.hasPermission(ADMIN_USERS_VIEW));
	const slugRenamed = computed(() => !!preset.value?.has_gateway_usage && preset.value.slug !== form.slug);
	const enabledLocked = computed(() => !!preset.value?.disabled_by_admin && !presetStore.scopes?.installation);
	const unavailable = computed<PresetUnavailable | null>(() => (preset.value?.unavailable === 'disabled' ? null : (preset.value?.unavailable ?? null)));
	const pageTitle = computed(() =>
		isNew ? store.getTranslation(arena ? 'presets.arena.new_title' : 'presets.editor.new_title') : form.name || preset.value?.name || t('loading')
	);
	const pageDescription = computed(() => {
		if (arena) return store.getTranslation('presets.arena.picker_subtitle', {count: String(form.levels.length)});
		if (isNew && !form.slug) return t('new_description');
		const key = presetKey(form.slug || '…');
		return baseModel.value ? `${baseModel.value.display_name} • ${key}` : key;
	});

	const settingsForm = useSettingsForm({
		value: () => form,
		restore: saved => Object.assign(form, saved),
		savedKey: 'presets.editor.saved',
		errorKey: 'presets.editor.save_error',
		canEdit: () => canEdit.value,
		validate: () => {
			if (!form.name.trim()) return 'presets.editor.name_required';
			if (!isValidPresetSlug(form.slug)) return 'presets.editor.slug_invalid';
			if (slugStatus.value === 'taken') return 'presets.editor.slug_taken';
			if (arena) return arenaProblem();
			if (form.levels.length > 0) return levelsProblem();
			if (!form.base_model_id) return 'presets.editor.model_required';
			return null;
		},
		save: savePreset,
	});
	settingsForm.register(assignmentPart);

	function levelsProblem(): string | null {
		const keys = form.levels.map(level => level.key.trim());
		if (form.levels.length < MIN_PRESET_LEVELS) return 'presets.editor.levels_too_few';
		if (keys.some(key => !isValidLevelKey(key)) || new Set(keys).size !== keys.length) return 'presets.editor.level_key_invalid';
		if (form.levels.some(level => !level.model_id)) return 'presets.editor.level_model_required';
		return null;
	}

	function arenaProblem(): string | null {
		const models = form.levels.map(level => level.model_id);
		if (models.length < MIN_PRESET_LEVELS || models.length > MAX_PRESET_LEVELS || models.some(model => !model)) return 'presets.arena.errors.models_count';
		if (new Set(models).size !== models.length) return 'presets.arena.errors.models_distinct';
		if (isNew && !newAssignment.value.length) return 'presets.arena.errors.scope';
		return null;
	}

	function levelRows(levels: PresetLevel[], models: (ModelList | null)[] = []): LevelRow[] {
		return levels.map((level, index) => {
			const model = models[index] ?? null;
			return {
				...levelRow(level.key, model),
				label: level.label ?? '',
				hint: level.hint ?? '',
				model_id: level.model_id,
				reasoning: {effort: level.reasoning.effort ?? null, budget_tokens: level.reasoning.budget_tokens ?? null},
			};
		});
	}

	function populate(source: SavePresetRequest, levelModels: (ModelList | null)[] = []) {
		form.name = source.name;
		form.slug = source.slug;
		form.description = source.description ?? '';
		form.icon = source.icon ?? '';
		form.is_enabled = source.is_enabled;
		form.base_model_id = source.base_model_id;
		form.system_prompt = source.system_prompt ?? '';
		form.prompt_visible = source.prompt_visible;
		form.subagent = source.subagent ?? false;
		for (const key of samplingKeys) form.sampling[key] = source.sampling[key] ?? null;
		form.sampling.stop = Array.isArray(source.sampling.stop) && source.sampling.stop.length > 0 ? [...source.sampling.stop] : null;
		form.reasoning_effort = source.reasoning.effort ?? null;
		form.reasoning_budget_tokens = source.reasoning.budget_tokens ?? null;
		form.tool_ids = [...source.tool_ids];
		form.knowledge_base_ids = [...(source.knowledge_base_ids ?? [])];
		form.tools_locked = source.tools_locked;
		form.starters = [...source.starters, '', '', '', ''].slice(0, MAX_STARTERS);
		form.levels = levelRows(source.levels, levelModels);
		form.default_level = source.default_level ?? form.levels[0]?.key ?? null;
		form.arena = {stream_responses: source.arena?.stream_responses ?? true, show_reasoning: source.arena?.show_reasoning ?? false};
	}

	function buildRequest(): SavePresetRequest {
		const sampling = Object.fromEntries(
			samplingKeys.map(key => [key, form.sampling[key]]).filter(([, value]) => value !== null && !(Array.isArray(value) && value.length === 0))
		);
		const optional = (value: string) => (value.trim() ? value.trim() : null);
		const levels: PresetLevel[] = form.levels.map((level, index) => ({
			key: arena ? `m${index + 1}` : level.key.trim(),
			label: optional(level.label),
			hint: optional(level.hint),
			model_id: level.model_id,
			reasoning: {effort: level.reasoning.effort, budget_tokens: level.reasoning.budget_tokens},
		}));
		const defaultLevel = (arena ? null : levels.find(level => level.key === form.default_level)) ?? levels[0];
		return {
			slug: form.slug.trim(),
			name: form.name.trim(),
			description: optional(form.description),
			icon: optional(form.icon ?? ''),
			base_model_id: defaultLevel?.model_id ?? form.base_model_id,
			system_prompt: optional(form.system_prompt),
			sampling,
			reasoning: {effort: form.reasoning_effort, budget_tokens: form.reasoning_budget_tokens},
			tool_ids: [...form.tool_ids],
			tools_locked: form.tools_locked,
			...(arena ? {} : {knowledge_base_ids: [...form.knowledge_base_ids]}),
			levels,
			default_level: defaultLevel?.key ?? null,
			starters: form.starters.map(starter => starter.trim()).filter(Boolean),
			prompt_visible: form.prompt_visible,
			is_enabled: form.is_enabled,
			subagent: !arena && form.subagent,
			arena: {...form.arena},
			...(isNew ? scopeRequest() : {}),
			...(isNew && arena ? {mode: 'arena' as const} : {}),
		};
	}

	function scopeRequest(): Pick<SavePresetRequest, 'scope' | 'team_id'> {
		const target = newAssignment.value[0];
		if (target?.kind === 'team' && target.id) return {scope: 'team', team_id: target.id};
		return {scope: target?.kind === 'everyone' ? 'installation' : 'personal'};
	}

	function isOwnScope(target: AssignmentOption) {
		return target.kind === 'user' && (!target.id || target.id === store.auth.user?.id);
	}

	function scopeName(target: AssignmentOption) {
		if (preset.value?.shared) return store.getTranslation('presets.scope.shared');
		if (target.kind === 'everyone') return store.getTranslation('assignments.everyone');
		return isOwnScope(target) ? store.getTranslation('presets.scope.personal') : target.label;
	}

	function describeShare(target: AssignmentOption) {
		if ('owner' in target && target.owner && preset.value?.shared) return t('owner_effect.shared');
		if (preset.value?.managed_by_config_file) return t(`share_effect.${target.kind}`, {name: target.label});
		if ('role' in target && target.role === 'editor') return t(`share_effect.${target.kind}_editor`, {name: target.label});
		if (assignment.value.some(current => current.owner && current.kind === target.kind && current.id === target.id))
			return t(`owner_effect.${isOwnScope(target) ? 'personal' : target.kind}`, {name: target.label});
		return t(`share_effect.${target.kind}`, {name: target.label});
	}

	const SHARE_USER_PAGE_SIZE = 50;
	let shareSearchTimer: ReturnType<typeof setTimeout> | undefined;
	let shareSearchTerm = '';

	async function loadShareUsers(search = '') {
		if (!storedAssignment.value?.kinds.includes('user')) return;
		shareSearchTerm = search;
		try {
			const list = await adminUsers({page: 1, size: SHARE_USER_PAGE_SIZE, ...(search ? {search} : {})});
			if (shareSearchTerm === search) shareUsers.value = list.items.map(user => ({kind: 'user' as const, id: user.id, label: user.username || user.email}));
		} catch (e: any) {
			store.toast(store.getTranslation('assignments.load_error'), {type: 'error', description: errorMessage(e, '')});
		}
	}

	onBeforeUnmount(() => clearTimeout(shareSearchTimer));

	function searchShareUsers(term: string) {
		clearTimeout(shareSearchTimer);
		shareSearchTimer = setTimeout(() => loadShareUsers(term), 250);
	}

	function describeScope(target: AssignmentOption) {
		if (target.kind === 'team') return target.label ? t('sharing_effect.team', {team: target.label}) : t('sharing_effect.team_any');
		if (target.kind === 'everyone') return t('sharing_effect.everyone');
		return isOwnScope(target) ? t('sharing_effect.personal') : t('sharing_effect.owner', {name: target.label});
	}

	function initialAssignment() {
		const kind = route.query.scope === 'team' ? 'team' : route.query.scope === 'installation' ? 'everyone' : 'user';
		const option = assignmentOptions.value.find(candidate => candidate.kind === kind) ?? assignmentOptions.value[0];
		newAssignment.value = option ? [{...option, inherited: false, owner: true, role: null}] : [];
	}

	function applyPreset(loaded: PresetResponse) {
		preset.value = loaded;
		baseModel.value = loaded.base_model;
		baseModelKey.value = loaded.base_model?.model_id ?? null;
		populate(
			presetToRequest(loaded),
			loaded.levels.map(level => level.model)
		);
	}

	async function savePreset() {
		const body = buildRequest();
		if (isNew) {
			const created = await presetStore.createPreset(body);
			setTimeout(() => router.replace(`${basePath}/${created.id}`), 0);
			return;
		}
		applyPreset(await presetStore.updatePreset(presetId, body));
	}

	let slugTimer: ReturnType<typeof setTimeout> | null = null;

	function checkSlug() {
		if (slugTimer) clearTimeout(slugTimer);
		const slug = form.slug;
		if (!slug) {
			slugStatus.value = 'idle';
			return;
		}
		if (!isValidPresetSlug(slug)) {
			slugStatus.value = 'invalid';
			return;
		}
		if (!isNew && slug === preset.value?.slug) {
			slugStatus.value = 'available';
			return;
		}
		slugStatus.value = 'checking';
		slugTimer = setTimeout(async () => {
			try {
				const result = await presetStore.checkSlug(slug, isNew ? undefined : presetId);
				if (form.slug === slug) slugStatus.value = !result.valid ? 'invalid' : result.available ? 'available' : 'taken';
			} catch {
				if (form.slug === slug) slugStatus.value = 'idle';
			}
		}, 300);
	}

	function onNameInput(value: string) {
		form.name = value;
		if (!slugTouched.value) {
			form.slug = slugify(value);
			checkSlug();
		}
	}

	function onSlugInput(value: string) {
		form.slug = value;
		slugTouched.value = true;
		checkSlug();
	}

	function onBaseSelected(model: ModelList | null) {
		baseModel.value = model;
		form.base_model_id = model?.id ?? '';
	}

	function onDeleted() {
		settingsForm.markSaved();
		router.push(basePath);
	}

	onMounted(async () => {
		if (isNew) {
			await presetStore.ensureScopes();
			initialAssignment();
			settingsForm.markSaved();
			const draft = presetStore.draft;
			presetStore.draft = null;
			if (draft) {
				populate(draft, draft.level_models);
				slugTouched.value = false;
				form.slug = slugify(form.name);
				checkSlug();
				baseModel.value = draft.base_model ?? null;
				baseModelKey.value = draft.base_model?.model_id ?? null;
			}
			return;
		}
		try {
			applyPreset(await presetStore.fetchPreset(presetId));
			settingsForm.markSaved();
			if (preset.value?.can_edit || preset.value?.managed_by_config_file) {
				await Promise.all([presetStore.ensureScopes(), loadAssignment(assignmentPath)]);
				await loadShareUsers();
			} else if (preset.value?.disabled_by_admin) await presetStore.ensureScopes();
			slugStatus.value = 'available';
			settingsForm.markSaved();
		} catch {
			notFound.value = true;
		} finally {
			loading.value = false;
		}
	});

	return (
		<SettingsPage
			title={pageTitle.value}
			description={pageDescription.value}
			form={unref(settingsForm)}
			leadingSlot={() => (
				<>
					<ShadButton
						class='shrink-0'
						variant='ghost'
						size='icon'
						testID='preset-editor-back'
						onClick={() => {
							router.push(unref(basePath));
						}}
					>
						<ArrowLeft class='h-4 w-4' />
					</ShadButton>
					<View class='flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted'>
						<If
							when={form.icon}
							else={
								<If when={unref(arena)} else={<Wand2 class='h-5 w-5 text-primary' />}>
									<Swords class='h-5 w-5 text-primary' />
								</If>
							}
						>
							<HtmlImg class='shrink h-full w-full object-cover' src={form.icon} alt='' />
						</If>
					</View>
				</>
			)}
			actionsSlot={() => (
				<>
					<If when={sharedWith.value}>
						<ShadButton
							variant='outline'
							accessibilityHint={t('sharing_title')}
							testID='preset-sharing-badge'
							onClick={() => {
								currentTab.value = 'sharing';
							}}
						>
							<Dynamic class='h-4 w-4' is={SCOPE_ICONS[sharedWith.value.kind]} />
							<Text class='shrink max-w-40 truncate'>{scopeName(sharedWith.value)}</Text>
							<If when={shareCount.value}>
								<Text class='shrink min-w-auto rounded-full bg-muted px-1.5 text-xs text-muted-foreground' testID='preset-sharing-count'>
									{'+'}
									{shareCount.value}
								</Text>
							</If>
						</ShadButton>
					</If>
					<If when={!isNew && canManage.value}>
						<ShadButton
							variant='outline'
							testID='preset-editor-delete'
							onClick={() => {
								deleteOpen.value = true;
							}}
						>
							<Trash2 class='h-4 w-4' />
							<Text class='shrink min-w-auto'>{store.getTranslation('presets.settings.delete')}</Text>
						</ShadButton>
					</If>
				</>
			)}
		>
			<If
				when={loading.value}
				else={
					<If
						when={notFound.value}
						else={
							<>
								<If when={unavailable.value}>
									<View
										class='mb-5 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive'
										testID='preset-broken-banner'
									>
										<AlertTriangle class='mt-0.5 h-4 w-4 shrink-0' />
										<Text class='shrink min-w-auto'>{store.getTranslation(`presets.editor.broken.${unavailable.value}`)}</Text>
									</View>
								</If>
								<If when={preset.value?.managed_by_config_file}>
									<View class='mb-5 flex flex-col'>
										<SettingsConfigFileNotice hint={unref(arena) ? 'arena' : 'preset'} testID='preset-config-file' />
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
										<Each of={each(tabs.value)} key={tab => tab}>
											{tab => (
												<ShadTabsTrigger value={tab()} testID={`preset-tab-${tab()}`}>
													<Text class='shrink min-w-auto'>{t(`tabs.${tab()}`)}</Text>
												</ShadTabsTrigger>
											)}
										</Each>
									</ShadTabsList>
								</ShadTabs>
								<View class='flex flex-col'>
									<DisabledArea disabled={!canEdit.value}>
										<SettingsPresetsGeneralTab
											form={form}
											slugStatus={slugStatus.value}
											baseModelKey={baseModelKey.value}
											slugRenamed={slugRenamed.value}
											enabledLocked={enabledLocked.value}
											levelsActive={form.levels.length > 0}
											disabled={!canEdit.value}
											arena={unref(arena)}
											onName={onNameInput}
											onSlug={onSlugInput}
											onBaseKey={value => (baseModelKey.value = value)}
											onBase={onBaseSelected}
											classList={{hidden: !(currentTab.value === 'general')}}
										/>
										<If when={!unref(arena)}>
											<SettingsPresetsLevelsTab
												form={form}
												slug={form.slug}
												baseModel={baseModel.value}
												disabled={!canEdit.value}
												classList={{hidden: !(currentTab.value === 'levels')}}
											/>
										</If>
										<If when={unref(arena)}>
											<SettingsArenasModelsTab form={form} disabled={!canEdit.value} classList={{hidden: !(currentTab.value === 'models')}} />
										</If>
										<If when={unref(arena)}>
											<View class='block space-y-3' classList={{hidden: !(currentTab.value === 'options')}}>
												<Each of={each(ARENA_OPTIONS)} key={option => option}>
													{option => (
														<View class='flex items-center justify-between rounded-lg border border-border p-3'>
															<View class='shrink min-w-auto block space-y-0.5'>
																<ShadLabel>
																	<Text class='shrink min-w-auto'>{store.getTranslation(`presets.arena.${option()}`)}</Text>
																</ShadLabel>
																<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
																	{store.getTranslation(`presets.arena.${option()}_description`)}
																</Text>
															</View>
															<ShadSwitch
																modelValue={form.arena[option()]}
																onUpdateModelValue={($value: any) => {
																	form.arena[option()] = $value;
																}}
																testID={`arena-option-${option()}`}
															/>
														</View>
													)}
												</Each>
											</View>
										</If>
									</DisabledArea>
									<If when={unref(arena) && !isNew && currentTab.value === 'results'}>
										<SettingsArenasResultsTab presetId={unref(presetId)} />
									</If>
									<View class='block space-y-3' classList={{hidden: !(currentTab.value === 'sharing')}}>
										<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
											{t('sharing_title')}
										</Text>
										<If
											when={isNew}
											else={
												<SettingsAssignmentPicker
													modelValue={assignment.value}
													options={shareOptions.value}
													kinds={unref(storedAssignment)?.kinds ?? []}
													roles={unref(storedAssignment)?.roles ?? []}
													disabled={!unref(storedAssignment)?.kinds.length}
													description={
														preset.value?.managed_by_config_file
															? undefined
															: t(canManage.value ? 'sharing_description' : 'scope_description')
													}
													describe={describeShare}
													note={t('sharing_note')}
													testId='preset-sharing'
													onUpdateModelValue={unref(stageAssignment)}
													onSearch={searchShareUsers}
												/>
											}
										>
											<SettingsAssignmentPicker
												single
												modelValue={assignment.value}
												options={assignmentOptions.value}
												kinds={[]}
												description={t('owner_description')}
												describe={describeScope}
												note={t('owner_note')}
												testId='preset-scope'
												onUpdateModelValue={targets => (newAssignment.value = targets)}
											/>
										</If>
										<If when={usersNeedView.value}>
											<View class='flex items-start gap-2 text-xs text-muted-foreground' testID='preset-sharing-users-hidden' web={{element: 'p'}}>
												<Info class='mt-px h-3.5 w-3.5 shrink-0' />
												<Text class='shrink min-w-auto'>{t('users_need_view')}</Text>
											</View>
										</If>
									</View>
									<DisabledArea disabled={!canEdit.value}>
										<View class='block space-y-4' classList={{hidden: !(currentTab.value === 'instructions')}}>
											<SettingsModelsPromptTab
												form={form}
												titleKey='presets.editor.instructions_title'
												descriptionKey='presets.editor.instructions_description'
											/>
											<View class='flex items-center justify-between rounded-lg border border-border p-3'>
												<View class='shrink min-w-auto block space-y-0.5'>
													<ShadLabel>
														<Text class='shrink min-w-auto'>{t('prompt_visible')}</Text>
													</ShadLabel>
													<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
														{t('prompt_visible_description')}
													</Text>
												</View>
												<ShadSwitch
													modelValue={form.prompt_visible}
													onUpdateModelValue={($value: any) => {
														form.prompt_visible = $value;
													}}
												/>
											</View>
										</View>
										<SettingsModelsParametersTab
											form={form}
											capabilities={baseModel.value?.capabilities ?? []}
											classList={{hidden: !(currentTab.value === 'parameters')}}
										/>
										<If when={!unref(arena)}>
											<SettingsPresetsToolsTab
												form={form}
												capabilities={baseModel.value?.capabilities ?? null}
												classList={{hidden: !(currentTab.value === 'tools')}}
											/>
										</If>
										<If when={!unref(arena) && currentTab.value === 'knowledge'}>
											<SettingsPresetsKnowledgeTab form={form} />
										</If>
										<If when={!unref(arena)}>
											<SettingsPresetsStartersTab form={form} classList={{hidden: !(currentTab.value === 'starters')}} />
										</If>
									</DisabledArea>
								</View>
							</>
						}
					>
						<View class='flex items-center justify-center py-12 text-muted-foreground'>
							<Text class='shrink min-w-auto' web={{element: 'p'}}>
								{t('not_found')}
							</Text>
						</View>
					</If>
				}
			>
				<SettingsDetailSkeleton tabs />
			</If>
			<SettingsPresetsDeleteDialog
				preset={deleteOpen.value ? preset.value : null}
				onClose={() => {
					deleteOpen.value = false;
				}}
				onDeleted={onDeleted}
			/>
		</SettingsPage>
	);
}
