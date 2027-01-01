import {window} from '../../../lib/browser';
import {View, Text, Scroll, windowSize} from 'nsh';
import {barsPadding} from '../../../lib/screen';
import {each, css, onKeys, allKeys, unref} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {DisabledArea, HtmlDiv, HtmlLabel} from '../../../ui/html';
import SettingsGuardRuleFlow from './RuleFlow';
import SettingsGuardChoiceCard from './ChoiceCard';
import SettingsAssignmentPicker from '../AssignmentPicker';
import SettingsGuardExampleList from './ExampleList';
import SettingsGuardTestPanel from './TestPanel';
import SettingsGuardEventsTable from './EventsTable';
import SettingsSaveBar from '../SaveBar';
import SettingsConfigFileNotice from '../ConfigFileNotice';
import {
	ShadButton,
	ShadInput,
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
	ShadSkeleton,
	ShadLabel,
	ShadSwitch,
	ShadFormField,
	ShadFormFieldDescription,
	ShadTextarea,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadDialogFooter,
} from '../../../ui';
import {ArrowLeft, Trash2, X} from '../../../lib/icons';
import DefaultModelPicker from '../DefaultModelPicker';
import type {GuardFlowStep} from './RuleFlow';
import {useMainStore} from '../../../stores';
import {useGuardStore} from '../../../stores/guardStore';
import {ADMIN_GUARD_EDIT, ADMIN_GUARD_EVENTS_VIEW, ADMIN_GUARD_TEST} from '../../../../legacy/types/generated/permissions';
import type {AssignmentOption} from '../../../../legacy/types/assignments';
import type {FlowOutcome} from '../../../../legacy/types/generated/FlowOutcome';
import type {GuardRuleResponse} from '../../../../legacy/types/generated/GuardRuleResponse';
import type {GuardRuleInput} from '../../../../legacy/types/generated/GuardRuleInput';
import type {GuardSource} from '../../../../legacy/types/generated/GuardSource';
import type {GuardTestResponse} from '../../../../legacy/types/generated/GuardTestResponse';
import {
	GUARD_TEMPLATES,
	GUARD_SENSITIVITY,
	emptyGuardRule,
	guardCheck,
	guardNode,
	guardActionOf,
	setGuardNode,
	guardRuleToInput,
	guardErrorMessage,
	GUARD_SOURCES,
	sensitivityOf,
} from '../../../utils/guard';
import {useRoute, useRouter, useNuxtApp} from '../../../lib/nuxt';
import {computed, ref, reactive, watch, onMounted} from '../../../lib/vue';
import {useSettingsForm} from '../../../composables/useSettingsForm';
import {useAssignments} from '../../../composables/useAssignments';
import {errorMessage} from '../../../utils/format';
import {adminModelsPath} from '../../../composables/api/models';
import type {GuardSensitivity} from '../../../utils/guard';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsGuardEditor(props: ComponentProps) {
	const ACTIONS = ['block', 'reroute', 'log_only'] as const;
	const MODES = ['monitor', 'enforce'] as const;
	const TEMPLATE_CHOICES = [...GUARD_TEMPLATES, 'custom'] as const;
	type TemplateChoice = (typeof TEMPLATE_CHOICES)[number];

	const SENSITIVITY_LEVELS = Object.keys(GUARD_SENSITIVITY) as GuardSensitivity[];
	const PANEL_TITLES: Record<GuardFlowStep, string> = {source: 'step_who', check: 'step_when', match: 'step_then', no_match: 'step_then', error: 'on_error'};

	const store = useMainStore();
	const guardStore = useGuardStore();
	const route = useRoute();
	const router = useRouter();
	const t = (key: string) => store.getTranslation(`guard.settings.editor.${key}`);

	const ruleId = route.params.id as string;
	const isNew = ruleId === 'new';
	const managed = ref(false);
	const canEdit = computed(() => store.hasPermission(ADMIN_GUARD_EDIT) && !managed.value);
	const canTest = computed(() => store.hasPermission(ADMIN_GUARD_TEST));
	const tabs = computed(() => (!isNew && store.hasPermission(ADMIN_GUARD_EVENTS_VIEW) ? ['rule', 'events'] : ['rule']));
	const currentTab = ref('rule');
	const showPolicy = ref(!isNew);
	const selected = ref<GuardFlowStep | null>(isNew ? 'check' : null);
	const testOpen = ref(false);
	const panelWidth = ref(400);

	function setPanelWidth(width: number) {
		panelWidth.value = Math.min(760, Math.max(320, width));
	}

	function resizePanel(event: PointerEvent) {
		const [startX, startWidth] = [event.clientX, panelWidth.value];
		const move = (current: PointerEvent) => setPanelWidth(startWidth + current.clientX - startX);
		const stop = () => {
			window.removeEventListener('pointermove', move);
			window.removeEventListener('pointerup', stop);
		};
		window.addEventListener('pointermove', move);
		window.addEventListener('pointerup', stop);
	}
	const highlight = ref<FlowOutcome | null>(null);
	const loading = ref(!isNew);
	const notFound = ref(false);
	const deleteOpen = ref(false);
	const appliedTemplate = ref<TemplateChoice | null>(null);

	const form = reactive<GuardRuleInput>(emptyGuardRule());
	const check = computed(() => guardCheck(form));
	const matchNode = computed(() => guardNode(form, 'match'));
	const actionType = computed(() => guardActionOf(form));

	function chooseAction(action: (typeof ACTIONS)[number]) {
		setGuardNode(form, 'match', action === 'block' ? 'block' : action === 'reroute' ? 'route' : 'log');
		if (action !== 'reroute' && guardNode(form, 'error')?.type === 'route') setGuardNode(form, 'error', 'block');
	}
	const blockMessage = computed({
		get: () => (matchNode.value?.type === 'block' ? (matchNode.value.message ?? '') : ''),
		set: value => {
			if (matchNode.value?.type === 'block') matchNode.value.message = value || null;
		},
	});
	const showReason = computed({
		get: () => matchNode.value?.type === 'block' && matchNode.value.show_reason,
		set: value => {
			if (matchNode.value?.type === 'block') matchNode.value.show_reason = value;
		},
	});
	const errorType = computed(() => guardNode(form, 'error')?.type);
	const errorBlocks = computed(() => errorType.value === 'block');
	watch(
		() => (matchNode.value?.type === 'route' ? matchNode.value.model_id : null),
		modelId => {
			const error = guardNode(form, 'error');
			if (modelId !== null && error?.type === 'route') error.model_id = modelId;
		}
	);

	const lines = (value: string) =>
		value
			.split('\n')
			.map(line => line.trim())
			.filter(Boolean);
	const templateText = (template: TemplateChoice, key: string) =>
		template === 'custom' ? t(`template_custom_${key}`) : store.getTranslation(`guard.templates.${template}.${key}`);

	function buildInput(source: GuardRuleInput = form): GuardRuleInput {
		const input: GuardRuleInput = JSON.parse(JSON.stringify(source));
		input.name = input.name.trim();
		input.description = input.description?.trim() || undefined;
		const policy = guardCheck(input).policy;
		policy.positive_examples = lines(policy.positive_examples.join('\n'));
		policy.negative_examples = lines(policy.negative_examples.join('\n'));
		policy.categories = lines(policy.categories.join('\n'));
		return input;
	}

	const settingsForm = useSettingsForm({
		value: () => form,
		restore: saved => Object.assign(form, saved),
		normalize: value => buildInput(value),
		savedKey: 'guard.settings.editor.saved',
		errorKey: 'guard.settings.editor.save_error',
		canEdit: () => canEdit.value,
		validate: () => {
			if (!form.name.trim()) return 'guard.error.invalid_name';
			if (!check.value.model_id) return 'guard.settings.editor.model_required';
			if (!check.value.policy.description.trim()) return 'guard.error.invalid_policy';
			if (form.applies_to.length === 0) return 'guard.error.invalid_source';
			return null;
		},
		save: async () => {
			try {
				if (isNew) {
					const created = await guardStore.createRule(buildInput());
					setTimeout(() => router.replace(`/settings/guardrails/${created.id}?step=source`), 0);
					return;
				}
				Object.assign(form, guardRuleToInput(await guardStore.updateRule(ruleId, buildInput())));
			} catch (e: any) {
				throw new Error(guardErrorMessage(e, ''));
			}
		},
	});

	function applyTemplate(template: TemplateChoice) {
		const previous = appliedTemplate.value;
		if (!form.name.trim() || (previous && form.name === templateText(previous, 'name'))) form.name = template === 'custom' ? '' : templateText(template, 'name');
		appliedTemplate.value = template;
		showPolicy.value = template === 'custom';
		const policy = check.value.policy;
		policy.description = template === 'custom' ? '' : templateText(template, 'policy');
		policy.positive_examples = template === 'custom' ? [] : lines(templateText(template, 'positive'));
		policy.negative_examples = template === 'custom' ? [] : lines(templateText(template, 'negative'));
	}

	function showPath(result: GuardTestResponse) {
		const row = result.results[0];
		highlight.value = !row ? null : row.error ? 'error' : row.matched ? 'match' : 'no_match';
	}
	watch(form, () => (highlight.value = null), {deep: true});

	function toggleSource(source: GuardSource) {
		form.applies_to = form.applies_to.includes(source) ? form.applies_to.filter(current => current !== source) : [...form.applies_to, source];
	}

	const {data: assignments, targets: assignmentTargets, load: loadAssignments, stage: stageAssignments, part: assignmentsPart} = useAssignments();
	settingsForm.register(assignmentsPart);
	const assignmentPath = `/api/v1/admin/guard/rules/${ruleId}/assignments`;

	const targetsText = computed(() => {
		const targets = assignmentTargets.value;
		if (targets.some(target => target.kind === 'everyone')) return store.getTranslation('assignments.everyone');
		return targets.map(target => target.label).join(', ') || store.getTranslation('guard.settings.flow.nobody');
	});

	function describeTarget(target: AssignmentOption) {
		if (target.kind === 'everyone') return t('target_effect.everyone');
		return store.getTranslation(`guard.settings.editor.target_effect.${target.kind}`, {name: target.label});
	}

	async function remove() {
		try {
			await guardStore.deleteRule(ruleId);
			deleteOpen.value = false;
			settingsForm.markSaved();
			store.toast(t('deleted'), {type: 'success'});
			router.push('/settings/guardrails');
		} catch (e: any) {
			store.toast(t('delete_error'), {type: 'error', description: errorMessage(e, '')});
		}
	}

	onMounted(async () => {
		const tab = route.query.tab as string | undefined;
		if (route.query.step === 'source') selected.value = 'source';
		if (tab && tabs.value.includes(tab)) currentTab.value = tab;
		if (isNew) {
			settingsForm.markSaved();
			return;
		}
		try {
			const rule = await useNuxtApp().$customFetch<GuardRuleResponse>(`/api/v1/admin/guard/rules/${ruleId}`);
			managed.value = rule.managed_by_config_file;
			Object.assign(form, guardRuleToInput(rule));
			settingsForm.markSaved();
			if (!guardCheck(form)) notFound.value = true;
		} catch {
			notFound.value = true;
			loading.value = false;
			return;
		}
		try {
			await loadAssignments(assignmentPath);
		} catch (e: any) {
			store.toast(store.getTranslation('guard.settings.load_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			loading.value = false;
		}
	});

	return (
		<View class='shrink min-w-auto fixed inset-0 z-40 flex flex-col bg-background' style={barsPadding()} testID='guard-designer'>
			<View class='flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2' web={{element: 'header'}}>
				<ShadButton
					class='shrink-0'
					variant='ghost'
					size='icon'
					accessibilityLabel={t('back')}
					testID='guard-editor-back'
					onClick={() => {
						router.push('/settings/guardrails');
					}}
				>
					<ArrowLeft class='h-4 w-4' />
				</ShadButton>
				<ShadInput
					class='h-9 min-w-40 max-w-sm flex-1 font-medium'
					modelValue={form.name}
					onUpdateModelValue={($value: any) => {
						form.name = $value;
					}}
					disabled={!canEdit.value}
					placeholder={t('name_placeholder')}
					accessibilityLabel={t('name')}
					testID='guard-rule-name'
				/>
				<Text
					class={cx(
						'min-w-auto hidden shrink-0 rounded-full px-2 py-0.5 text-xs font-medium sm:inline',
						form.mode === 'enforce' ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'
					)}
					testID='guard-editor-mode'
				>
					{store.getTranslation(`guard.settings.mode.${form.mode}`)}
				</Text>
				<View class='min-w-auto ml-auto flex shrink-0 items-center gap-2'>
					<If when={tabs.value.length > 1}>
						<ShadTabs
							modelValue={currentTab.value}
							onUpdateModelValue={($value: any) => {
								currentTab.value = $value;
							}}
						>
							<ShadTabsList>
								<Each of={each(tabs.value)} key={tab => tab}>
									{tab => (
										<ShadTabsTrigger value={tab()} testID={`guard-editor-tab-${tab()}`}>
											<Text class='shrink min-w-auto'>{t(`tabs.${tab()}`)}</Text>
										</ShadTabsTrigger>
									)}
								</Each>
							</ShadTabsList>
						</ShadTabs>
					</If>
					<If when={canTest.value && currentTab.value === 'rule'}>
						<ShadButton
							variant={testOpen.value ? 'default' : 'outline'}
							testID='guard-test-toggle'
							onClick={() => {
								testOpen.value = !testOpen.value;
							}}
						>
							<Text class='shrink min-w-auto'>{t('try_title')}</Text>
						</ShadButton>
					</If>
					<If when={!isNew && canEdit.value}>
						<ShadButton
							variant='outline'
							size='icon'
							accessibilityLabel={t('delete')}
							accessibilityHint={t('delete')}
							testID='guard-editor-delete'
							onClick={() => {
								deleteOpen.value = true;
							}}
						>
							<Trash2 class='h-4 w-4' />
						</ShadButton>
					</If>
				</View>
			</View>
			<If when={managed.value}>
				<View class='block shrink-0 border-b border-border p-3'>
					<SettingsConfigFileNotice hint='guardrail' testID='guard-config-file' />
				</View>
			</If>
			<If
				when={loading.value}
				else={
					<If
						when={notFound.value}
						else={
							<>
								<View class='block relative min-h-0 flex-1' classList={{hidden: !(currentTab.value === 'rule')}}>
									<View class='block h-full' style={{paddingLeft: selected.value && windowSize().width >= 1024 ? panelWidth.value + 24 : 0}}>
										<SettingsGuardRuleFlow
											rule={form}
											targets={targetsText.value}
											selected={selected.value}
											highlight={highlight.value}
											onEdit={($event: any) => {
												selected.value = $event;
											}}
										/>
									</View>
									<If when={!selected.value && canEdit.value}>
										<Text class='pointer-events-none absolute inset-x-0 top-3 text-center text-xs text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('guard.settings.flow.hint')}
										</Text>
									</If>
									<If when={selected.value}>
										<View class='pointer-events-none absolute inset-3 z-10 flex items-start'>
											<View
												class={cx(
													'pointer-events-auto relative flex max-h-full max-w-full flex-col rounded-xl border border-border bg-card shadow-xl'
												)}
												testID={`guard-panel-${selected.value}`}
												style={css({width: `${panelWidth.value}px`})}
											>
												<HtmlDiv
													class='shrink absolute inset-y-3 -right-1 z-10 w-2 cursor-col-resize rounded-full transition-colors hover:bg-primary/40 focus-visible:bg-primary/40 focus-visible:outline-none'
													role='separator'
													accessibilityLabel={t('resize')}
													accessibilityHint={t('resize')}
													testID='guard-panel-resize'
													onPointerdown={resizePanel}
													onKeydown={allKeys(
														onKeys('left.prevent', () => {
															setPanelWidth(panelWidth.value - 24);
														}),
														onKeys('right.prevent', () => {
															setPanelWidth(panelWidth.value + 24);
														})
													)}
												/>
												<View class='flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3'>
													<Text class='shrink min-w-auto font-semibold text-foreground' role='header' accessibilityLevel={3}>
														{t(PANEL_TITLES[selected.value])}
													</Text>
													<ShadButton
														class='h-7 w-7'
														variant='ghost'
														size='icon'
														accessibilityLabel={store.getTranslation('common.close')}
														testID='guard-panel-close'
														onClick={() => {
															selected.value = null;
														}}
													>
														<X class='h-4 w-4' />
													</ShadButton>
												</View>
												<Scroll
													keyboardShouldPersistTaps='handled'
													class={cx('shrink min-h-0', unref(settingsForm).isDirty && 'scroll-pad-save-bar')}
													contentClass='block'
												>
													<DisabledArea disabled={!canEdit.value}>
														<View class='block min-w-0 space-y-5 p-4' disabled={!canEdit.value}>
															<If
																when={selected.value === 'source'}
																else={
																	<If
																		when={selected.value === 'check'}
																		else={
																			<If
																				when={selected.value === 'match'}
																				else={
																					<If when={selected.value === 'error'}>
																						<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
																							{t('on_error_hint')}
																						</Text>
																						<View class='grid gap-2'>
																							<SettingsGuardChoiceCard
																								title={t('on_error_block')}
																								hint={t('on_error_block_hint')}
																								selected={errorBlocks.value}
																								testID='guard-on-error-block'
																								onClick={() => {
																									setGuardNode(form, 'error', 'block');
																								}}
																							/>
																							<SettingsGuardChoiceCard
																								title={t('on_error_allow')}
																								hint={t('on_error_allow_hint')}
																								selected={errorType.value === 'pass'}
																								testID='guard-on-error-allow'
																								onClick={() => {
																									setGuardNode(form, 'error', 'pass');
																								}}
																							/>
																							<If when={matchNode.value?.type === 'route'}>
																								<SettingsGuardChoiceCard
																									title={t('on_error_reroute')}
																									hint={t('on_error_reroute_hint')}
																									selected={errorType.value === 'route'}
																									testID='guard-on-error-reroute'
																									onClick={() => {
																										setGuardNode(form, 'error', 'route', matchNode.value.model_id);
																									}}
																								/>
																							</If>
																						</View>
																						<ShadFormField>
																							<ShadLabel>
																								<Text class='shrink min-w-auto'>{t('timeout')}</Text>
																							</ShadLabel>
																							<ShadInput
																								class='w-32'
																								modelValue={check.value.timeout_ms}
																								onUpdateModelValue={($value: any) => {
																									check.value.timeout_ms = $value === '' ? '' : Number($value);
																								}}
																								type='number'
																								min='100'
																								max='30000'
																								step='100'
																								testID='guard-timeout'
																							/>
																							<ShadFormFieldDescription>
																								<Text>{t('timeout_hint')}</Text>
																							</ShadFormFieldDescription>
																						</ShadFormField>
																					</If>
																				}
																			>
																				<View class='grid gap-2'>
																					<Each of={each(ACTIONS)} key={action => action}>
																						{action => (
																							<SettingsGuardChoiceCard
																								title={t(`action_${action()}`)}
																								hint={t(`action_${action()}_hint`)}
																								selected={actionType.value === action()}
																								testID={`guard-action-${action()}`}
																								onClick={() => {
																									chooseAction(action());
																								}}
																							/>
																						)}
																					</Each>
																				</View>
																				<If when={matchNode.value?.type === 'route'}>
																					<View class='block space-y-1.5' testID='guard-route-model'>
																						<ShadLabel>
																							<Text class='shrink min-w-auto'>{t('route_model')}</Text>
																						</ShadLabel>
																						<DefaultModelPicker
																							modelValue={matchNode.value.model_id}
																							onUpdateModelValue={($value: any) => {
																								matchNode.value.model_id = $value;
																							}}
																							disabled={!canEdit.value}
																							endpoint={adminModelsPath}
																							selectedModelEndpoint={adminModelsPath}
																							valueMode='uuid'
																							placeholder={t('route_model_none')}
																							params={{type: 'chat'}}
																						/>
																						<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
																							{t('route_model_hint')}
																						</Text>
																					</View>
																				</If>
																				<If when={actionType.value === 'block'}>
																					<ShadFormField>
																						<ShadLabel>
																							<Text class='shrink min-w-auto'>{t('block_message')}</Text>
																						</ShadLabel>
																						<ShadInput
																							modelValue={blockMessage.value}
																							onUpdateModelValue={($value: any) => {
																								blockMessage.value = $value;
																							}}
																							placeholder={store.getTranslation('guard.blocked')}
																							testID='guard-block-message'
																						/>
																						<ShadFormFieldDescription>
																							<Text>{t('block_message_hint')}</Text>
																						</ShadFormFieldDescription>
																					</ShadFormField>
																					<HtmlLabel class='flex items-center justify-between gap-3 text-sm'>
																						<View class='shrink min-w-auto block'>
																							<Text class='font-medium text-foreground'>{t('show_reason')}</Text>
																							<Text class='block text-xs text-muted-foreground'>
																								{t('show_reason_hint')}
																							</Text>
																						</View>
																						<ShadSwitch
																							modelValue={showReason.value}
																							onUpdateModelValue={($value: any) => {
																								showReason.value = $value;
																							}}
																							testID='guard-show-reason'
																						/>
																					</HtmlLabel>
																					<View class='block space-y-1.5'>
																						<ShadLabel>
																							<Text class='shrink min-w-auto'>{t('preview')}</Text>
																						</ShadLabel>
																						<View
																							class='block space-y-0.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive'
																							testID='guard-block-preview'
																						>
																							<Text class='font-medium' web={{element: 'p'}}>
																								{store.getTranslation('chat.guard_blocked_title')}
																							</Text>
																							<Text web={{element: 'p'}}>
																								{blockMessage.value || store.getTranslation('guard.blocked')}
																							</Text>
																							<If when={showReason.value}>
																								<Text class='text-xs opacity-80' web={{element: 'p'}}>
																									{t('preview_reason')}
																								</Text>
																							</If>
																						</View>
																					</View>
																				</If>
																				<View class='block space-y-1.5'>
																					<ShadLabel>
																						<Text class='shrink min-w-auto'>{t('mode')}</Text>
																					</ShadLabel>
																					<View class='grid gap-2'>
																						<Each of={each(MODES)} key={mode => mode}>
																							{mode => (
																								<SettingsGuardChoiceCard
																									title={store.getTranslation(`guard.settings.mode.${mode()}`)}
																									hint={t(
																										mode() === 'enforce' ? 'enforce_on_hint' : 'enforce_off_hint'
																									)}
																									selected={form.mode === mode()}
																									testID={`guard-mode-${mode()}`}
																									onClick={() => {
																										form.mode = mode();
																									}}
																								/>
																							)}
																						</Each>
																					</View>
																				</View>
																			</If>
																		}
																	>
																		<If when={isNew}>
																			<View class='block space-y-1.5'>
																				<ShadLabel>
																					<Text class='shrink min-w-auto'>{t('templates_title')}</Text>
																				</ShadLabel>
																				<View class='grid gap-2'>
																					<Each of={each(TEMPLATE_CHOICES)} key={template => template}>
																						{template => (
																							<SettingsGuardChoiceCard
																								title={templateText(template(), 'name')}
																								hint={templateText(template(), 'summary')}
																								selected={appliedTemplate.value === template()}
																								testID={`guard-template-${template()}`}
																								onClick={() => {
																									applyTemplate(template());
																								}}
																							/>
																						)}
																					</Each>
																				</View>
																			</View>
																		</If>
																		<If when={appliedTemplate.value || !isNew}>
																			<ShadFormField>
																				<View class='flex items-center justify-between gap-2'>
																					<ShadLabel>
																						<Text class='shrink min-w-auto'>{t('policy')}</Text>
																					</ShadLabel>
																					<If when={!showPolicy.value}>
																						<ShadButton
																							type='button'
																							variant='ghost'
																							size='sm'
																							testID='guard-policy-edit'
																							onClick={() => {
																								showPolicy.value = true;
																							}}
																						>
																							<Text class='shrink min-w-auto'>{t('policy_edit')}</Text>
																						</ShadButton>
																					</If>
																				</View>
																				<If
																					when={showPolicy.value}
																					else={
																						<Text
																							class='rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground'
																							web={{element: 'p'}}
																						>
																							{check.value.policy.description}
																						</Text>
																					}
																				>
																					<ShadTextarea
																						modelValue={check.value.policy.description}
																						onUpdateModelValue={($value: any) => {
																							check.value.policy.description = $value;
																						}}
																						rows='3'
																						placeholder={t('policy_placeholder')}
																						testID='guard-policy'
																					/>
																				</If>
																				<If when={showPolicy.value}>
																					<ShadFormFieldDescription>
																						<Text>{t('policy_hint')}</Text>
																					</ShadFormFieldDescription>
																				</If>
																			</ShadFormField>
																			<View class='block space-y-1.5'>
																				<ShadLabel>
																					<Text class='shrink min-w-auto'>{t('positive_examples')}</Text>
																				</ShadLabel>
																				<SettingsGuardExampleList
																					modelValue={check.value.policy.positive_examples}
																					onUpdateModelValue={($value: any) => {
																						check.value.policy.positive_examples = $value;
																					}}
																					tone='match'
																					placeholder={t('example_placeholder')}
																					empty={t('examples_empty')}
																					testId='guard-positive-examples'
																				/>
																			</View>
																			<View class='block space-y-1.5'>
																				<ShadLabel>
																					<Text class='shrink min-w-auto'>{t('negative_examples')}</Text>
																				</ShadLabel>
																				<SettingsGuardExampleList
																					modelValue={check.value.policy.negative_examples}
																					onUpdateModelValue={($value: any) => {
																						check.value.policy.negative_examples = $value;
																					}}
																					tone='pass'
																					placeholder={t('example_placeholder')}
																					empty={t('examples_empty')}
																					testId='guard-negative-examples'
																				/>
																			</View>
																			<View class='block space-y-1.5'>
																				<ShadLabel>
																					<Text class='shrink min-w-auto'>{t('sensitivity')}</Text>
																				</ShadLabel>
																				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
																					{t('sensitivity_hint')}
																				</Text>
																				<View class='grid gap-2'>
																					<Each of={each(unref(SENSITIVITY_LEVELS))} key={level => level}>
																						{level => (
																							<SettingsGuardChoiceCard
																								title={t(`sensitivity_${level()}`)}
																								hint={store.getTranslation(
																									`guard.settings.editor.sensitivity_${level()}_hint`,
																									{
																										threshold: GUARD_SENSITIVITY[level()].toFixed(2),
																									}
																								)}
																								selected={sensitivityOf(check.value.threshold) === level()}
																								testID={`guard-sensitivity-${level()}`}
																								onClick={() => {
																									check.value.threshold = GUARD_SENSITIVITY[level()];
																								}}
																							/>
																						)}
																					</Each>
																				</View>
																			</View>
																			<ShadFormField>
																				<ShadLabel>
																					<Text class='shrink min-w-auto'>{t('context_messages')}</Text>
																				</ShadLabel>
																				<ShadInput
																					class='w-32'
																					modelValue={check.value.context_messages}
																					onUpdateModelValue={($value: any) => {
																						check.value.context_messages = $value === '' ? '' : Number($value);
																					}}
																					type='number'
																					min='0'
																					max='10'
																					testID='guard-context-messages'
																				/>
																				<ShadFormFieldDescription>
																					<Text>{t('context_messages_hint')}</Text>
																				</ShadFormFieldDescription>
																			</ShadFormField>
																			<View class='block space-y-1.5'>
																				<ShadLabel>
																					<Text class='shrink min-w-auto'>{t('check_model')}</Text>
																				</ShadLabel>
																				<View class='block' testID='guard-check-model'>
																					<DefaultModelPicker
																						modelValue={check.value.model_id}
																						onUpdateModelValue={($value: any) => {
																							check.value.model_id = $value;
																						}}
																						disabled={!canEdit.value}
																						endpoint={adminModelsPath}
																						selectedModelEndpoint={adminModelsPath}
																						valueMode='uuid'
																						placeholder={t('check_model_none')}
																						params={{type: 'guard'}}
																					/>
																				</View>
																				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
																					{t('check_model_hint')}
																				</Text>
																			</View>
																			<View class='block space-y-1.5'>
																				<ShadLabel>
																					<Text class='shrink min-w-auto'>{t('categories')}</Text>
																				</ShadLabel>
																				<SettingsGuardExampleList
																					modelValue={check.value.policy.categories}
																					onUpdateModelValue={($value: any) => {
																						check.value.policy.categories = $value;
																					}}
																					placeholder={t('category_placeholder')}
																					empty={t('categories_empty')}
																					testId='guard-categories'
																				/>
																				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
																					{t('categories_hint')}
																				</Text>
																			</View>
																		</If>
																	</If>
																}
															>
																<View class='block space-y-1.5'>
																	<ShadLabel>
																		<Text class='shrink min-w-auto'>{t('sources')}</Text>
																	</ShadLabel>
																	<View class='grid gap-2'>
																		<Each of={each(GUARD_SOURCES)} key={source => source}>
																			{source => (
																				<SettingsGuardChoiceCard
																					title={store.getTranslation(`guard.settings.source.${source()}`)}
																					hint={t(`source_hint.${source()}`)}
																					selected={form.applies_to.includes(source())}
																					testID={`guard-source-${source()}`}
																					onClick={() => {
																						toggleSource(source());
																					}}
																				/>
																			)}
																		</Each>
																	</View>
																</View>
																<View class='block space-y-2'>
																	<ShadLabel>
																		<Text class='shrink min-w-auto'>{t('targets_title')}</Text>
																	</ShadLabel>
																	<If
																		when={isNew}
																		else={
																			<SettingsAssignmentPicker
																				modelValue={unref(assignmentTargets)}
																				context='guardrails'
																				disabled={!canEdit.value || !unref(assignments)}
																				description={t('targets_description')}
																				describe={describeTarget}
																				emptyHint={t('targets_empty')}
																				testId='guard-targets'
																				onUpdateModelValue={unref(stageAssignments)}
																			/>
																		}
																	>
																		<Text
																			class='rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground'
																			testID='guard-targets-save-first'
																			web={{element: 'p'}}
																		>
																			{t('targets_save_first')}
																		</Text>
																	</If>
																</View>
																<HtmlLabel class='flex items-center justify-between gap-3 text-sm'>
																	<Text class='shrink min-w-auto font-medium text-foreground'>{t('enabled')}</Text>
																	<ShadSwitch
																		modelValue={form.enabled}
																		onUpdateModelValue={($value: any) => {
																			form.enabled = $value;
																		}}
																		testID='guard-rule-enabled-switch'
																	/>
																</HtmlLabel>
																<ShadFormField>
																	<ShadLabel>
																		<Text class='shrink min-w-auto'>{t('priority')}</Text>
																	</ShadLabel>
																	<ShadInput
																		class='w-32'
																		modelValue={form.priority}
																		onUpdateModelValue={($value: any) => {
																			form.priority = $value === '' ? '' : Number($value);
																		}}
																		type='number'
																		testID='guard-priority'
																	/>
																	<ShadFormFieldDescription>
																		<Text>{t('priority_hint')}</Text>
																	</ShadFormFieldDescription>
																</ShadFormField>
															</If>
														</View>
													</DisabledArea>
												</Scroll>
											</View>
										</View>
									</If>
									<If when={canTest.value && testOpen.value}>
										<View class='pointer-events-none absolute inset-3 z-10 flex items-start justify-end'>
											<Scroll
												keyboardShouldPersistTaps='handled'
												class={cx('pointer-events-auto max-h-full w-[23rem] max-w-full rounded-xl border border-border bg-card shadow-xl')}
												contentClass='block p-4'
												testID='guard-test-window'
												web={{element: 'aside'}}
											>
												<View class='flex items-center justify-between gap-2'>
													<Text class='shrink min-w-auto font-semibold text-foreground' role='header' accessibilityLevel={3}>
														{t('try_title')}
													</Text>
													<ShadButton
														class='h-7 w-7'
														variant='ghost'
														size='icon'
														accessibilityLabel={store.getTranslation('common.close')}
														onClick={() => {
															testOpen.value = false;
														}}
													>
														<X class='h-4 w-4' />
													</ShadButton>
												</View>
												<Text class='mb-3 text-xs text-muted-foreground' web={{element: 'p'}}>
													{t('test_hint')}
												</Text>
												<SettingsGuardTestPanel draft={buildInput()} compact onResult={showPath} />
											</Scroll>
										</View>
									</If>
								</View>
								<If when={currentTab.value === 'events'}>
									<Scroll
										keyboardShouldPersistTaps='handled'
										class={cx('min-h-0 flex-1', unref(settingsForm).isDirty && 'scroll-pad-save-bar')}
										contentClass='block p-4'
									>
										<SettingsGuardEventsTable ruleId={unref(ruleId)} />
									</Scroll>
								</If>
							</>
						}
					>
						<View class='flex flex-1 items-center justify-center text-muted-foreground'>
							<Text class='shrink min-w-auto'>{t('not_found')}</Text>
						</View>
					</If>
				}
			>
				<View class='block flex-1 p-6'>
					<ShadSkeleton class='h-full w-full rounded-xl' />
				</View>
			</If>
			<View
				class='shrink pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3'
				style={selected.value && currentTab.value === 'rule' && windowSize().width >= 1024 ? {paddingLeft: panelWidth.value + 24} : undefined}
			>
				<View class='shrink block pointer-events-auto w-full max-w-xl'>
					<SettingsSaveBar form={unref(settingsForm)} />
				</View>
			</View>
			<ShadDialog
				open={deleteOpen.value}
				onUpdateOpen={($event: any) => {
					deleteOpen.value = $event;
				}}
			>
				<ShadDialogContent>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{t('delete_title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{t('delete_description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								deleteOpen.value = false;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton variant='destructive' testID='guard-delete-confirm' onClick={remove}>
							<Text class='shrink min-w-auto'>{t('delete')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</View>
	);
}
