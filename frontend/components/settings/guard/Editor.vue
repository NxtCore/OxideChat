<template>
	<div class="fixed inset-0 z-40 flex flex-col bg-background" data-testid="guard-designer">
		<header class="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3">
			<ShadButton variant="ghost" size="icon" class="shrink-0" :aria-label="t('back')" data-testid="guard-editor-back" @click="router.push('/settings/guardrails')">
				<ArrowLeft class="h-4 w-4" />
			</ShadButton>
			<ShadInput v-model="form.name" :disabled="!canEdit" class="h-9 max-w-sm font-medium" :placeholder="t('name_placeholder')" :aria-label="t('name')" data-testid="guard-rule-name" />
			<span
				class="hidden shrink-0 rounded-full px-2 py-0.5 text-xs font-medium sm:inline"
				:class="form.mode === 'enforce' ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'"
				data-testid="guard-editor-mode"
			>
				{{ store.getTranslation(`guard.settings.mode.${form.mode}`) }}
			</span>
			<div class="ml-auto flex shrink-0 items-center gap-2">
				<ShadTabs v-if="tabs.length > 1" v-model="currentTab">
					<ShadTabsList>
						<ShadTabsTrigger v-for="tab in tabs" :key="tab" :value="tab" :data-testid="`guard-editor-tab-${tab}`">{{ t(`tabs.${tab}`) }}</ShadTabsTrigger>
					</ShadTabsList>
				</ShadTabs>
				<ShadButton v-if="canTest && currentTab === 'rule'" :variant="testOpen ? 'default' : 'outline'" data-testid="guard-test-toggle" @click="testOpen = !testOpen">
					{{ t('try_title') }}
				</ShadButton>
				<ShadButton v-if="!isNew && canEdit" variant="outline" size="icon" :aria-label="t('delete')" :title="t('delete')" data-testid="guard-editor-delete" @click="deleteOpen = true">
					<Trash2 class="h-4 w-4" />
				</ShadButton>
			</div>
		</header>

		<div v-if="loading" class="flex-1 p-6">
			<ShadSkeleton class="h-full w-full rounded-xl" />
		</div>
		<div v-else-if="notFound" class="flex flex-1 items-center justify-center text-muted-foreground">{{ t('not_found') }}</div>

		<template v-else>
			<div v-show="currentTab === 'rule'" class="relative min-h-0 flex-1">
				<div class="h-full" :class="selected ? 'lg:pl-[var(--panel)]' : ''" :style="{'--panel': `${panelWidth + 24}px`}">
					<SettingsGuardRuleFlow :rule="form" :targets="targetsText" :selected="selected" :highlight="highlight" @edit="selected = $event" />
				</div>
				<p v-if="!selected" class="pointer-events-none absolute inset-x-0 top-3 text-center text-xs text-muted-foreground">{{ store.getTranslation('guard.settings.flow.hint') }}</p>

				<div
					v-if="selected"
					class="absolute left-3 top-3 z-10 flex max-h-[calc(100%-1.5rem)] max-w-[calc(100%-1.5rem)] flex-col rounded-xl border border-border bg-card shadow-xl"
					:style="{width: `${panelWidth}px`}"
					:data-testid="`guard-panel-${selected}`"
				>
					<div
						role="separator"
						aria-orientation="vertical"
						tabindex="0"
						class="absolute inset-y-3 -right-1 z-10 w-2 cursor-col-resize rounded-full transition-colors hover:bg-primary/40 focus-visible:bg-primary/40 focus-visible:outline-none"
						:aria-label="t('resize')"
						:title="t('resize')"
						data-testid="guard-panel-resize"
						@pointerdown.prevent="resizePanel"
						@keydown.left.prevent="setPanelWidth(panelWidth - 24)"
						@keydown.right.prevent="setPanelWidth(panelWidth + 24)"
					/>
					<div class="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
						<h3 class="font-semibold text-foreground">{{ t(PANEL_TITLES[selected]) }}</h3>
						<ShadButton variant="ghost" size="icon" class="h-7 w-7" :aria-label="store.getTranslation('common.close')" data-testid="guard-panel-close" @click="selected = null">
							<X class="h-4 w-4" />
						</ShadButton>
					</div>
					<div class="min-h-0 overflow-y-auto overflow-x-hidden">
					<fieldset :disabled="!canEdit" class="min-w-0 space-y-5 p-4">
						<template v-if="selected === 'source'">
							<div class="space-y-1.5">
								<ShadLabel>{{ t('sources') }}</ShadLabel>
								<div class="grid gap-2">
									<SettingsGuardChoiceCard
										v-for="source in GUARD_SOURCES"
										:key="source"
										:title="store.getTranslation(`guard.settings.source.${source}`)"
										:hint="t(`source_hint.${source}`)"
										:selected="form.applies_to.includes(source)"
										:data-testid="`guard-source-${source}`"
										@click="toggleSource(source)"
									/>
								</div>
							</div>
							<div class="space-y-2">
								<ShadLabel>{{ t('targets_title') }}</ShadLabel>
								<p v-if="isNew" class="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground" data-testid="guard-targets-save-first">{{ t('targets_save_first') }}</p>
								<SettingsAssignmentPicker
									v-else
									:model-value="assignmentTargets"
									:options="assignmentOptions"
									:kinds="(assignments?.kinds ?? []).filter(kind => !PICKED_ELSEWHERE.includes(kind))"
									:disabled="!canEdit || !assignments"
									:description="t('targets_description')"
									:describe="describeTarget"
									:empty-hint="t('targets_empty')"
									test-id="guard-targets"
									@update:model-value="stageAssignments"
									@search="searchUsers"
								/>
								<div v-if="!isNew && canEdit" data-testid="guard-target-model">
									<DefaultModelPicker
										:model-value="null"
										:disabled="!assignments"
										:endpoint="adminModelsPath"
										value-mode="uuid"
										:placeholder="t('targets_model_add')"
										:params="{type: 'chat'}"
										:presets="presets.map(preset => ({id: preset.id ?? '', name: preset.label}))"
										@update:model-value="addTarget('model', $event)"
										@preset="addTarget('preset', $event)"
									/>
								</div>
							</div>
							<label class="flex items-center justify-between gap-3 text-sm">
								<span class="font-medium text-foreground">{{ t('enabled') }}</span>
								<ShadSwitch v-model:model-value="form.enabled" data-testid="guard-rule-enabled-switch" />
							</label>
							<div class="space-y-1.5">
								<ShadLabel>{{ t('priority') }}</ShadLabel>
								<ShadInput v-model.number="form.priority" type="number" class="w-32" data-testid="guard-priority" />
								<p class="text-xs text-muted-foreground">{{ t('priority_hint') }}</p>
							</div>
						</template>

						<template v-else-if="selected === 'check'">
							<div v-if="isNew" class="space-y-1.5">
								<ShadLabel>{{ t('templates_title') }}</ShadLabel>
								<div class="grid gap-2">
									<SettingsGuardChoiceCard
										v-for="template in TEMPLATE_CHOICES"
										:key="template"
										:title="templateText(template, 'name')"
										:hint="templateText(template, 'summary')"
										:selected="appliedTemplate === template"
										:data-testid="`guard-template-${template}`"
										@click="applyTemplate(template)"
									/>
								</div>
							</div>
							<template v-if="appliedTemplate || !isNew">
								<div class="space-y-1.5">
									<div class="flex items-center justify-between gap-2">
										<ShadLabel>{{ t('policy') }}</ShadLabel>
										<ShadButton v-if="!showPolicy" type="button" variant="ghost" size="sm" data-testid="guard-policy-edit" @click="showPolicy = true">{{ t('policy_edit') }}</ShadButton>
									</div>
									<ShadTextarea v-if="showPolicy" v-model="check.policy.description" rows="3" :placeholder="t('policy_placeholder')" data-testid="guard-policy" />
									<p v-else class="rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground">{{ check.policy.description }}</p>
									<p v-if="showPolicy" class="text-xs text-muted-foreground">{{ t('policy_hint') }}</p>
								</div>
								<div class="space-y-1.5">
									<ShadLabel>{{ t('positive_examples') }}</ShadLabel>
									<SettingsGuardExampleList v-model="check.policy.positive_examples" tone="match" :placeholder="t('example_placeholder')" :empty="t('examples_empty')" test-id="guard-positive-examples" />
								</div>
								<div class="space-y-1.5">
									<ShadLabel>{{ t('negative_examples') }}</ShadLabel>
									<SettingsGuardExampleList v-model="check.policy.negative_examples" tone="pass" :placeholder="t('example_placeholder')" :empty="t('examples_empty')" test-id="guard-negative-examples" />
								</div>
								<div class="space-y-1.5">
									<ShadLabel>{{ t('sensitivity') }}</ShadLabel>
									<p class="text-xs text-muted-foreground">{{ t('sensitivity_hint') }}</p>
									<div class="grid gap-2">
										<SettingsGuardChoiceCard
											v-for="level in SENSITIVITY_LEVELS"
											:key="level"
											:title="t(`sensitivity_${level}`)"
											:hint="store.getTranslation(`guard.settings.editor.sensitivity_${level}_hint`, {threshold: GUARD_SENSITIVITY[level].toFixed(2)})"
											:selected="sensitivityOf(check.threshold) === level"
											:data-testid="`guard-sensitivity-${level}`"
											@click="check.threshold = GUARD_SENSITIVITY[level]"
										/>
									</div>
								</div>
								<div class="space-y-1.5">
									<ShadLabel>{{ t('context_messages') }}</ShadLabel>
									<ShadInput v-model.number="check.context_messages" type="number" min="0" max="10" class="w-32" data-testid="guard-context-messages" />
									<p class="text-xs text-muted-foreground">{{ t('context_messages_hint') }}</p>
								</div>
								<div class="space-y-1.5">
									<ShadLabel>{{ t('check_model') }}</ShadLabel>
									<div data-testid="guard-check-model">
										<DefaultModelPicker
											v-model="check.model_id"
											:disabled="!canEdit"
											:endpoint="adminModelsPath"
											:selected-model-endpoint="adminModelsPath"
											value-mode="uuid"
											:placeholder="t('check_model_none')"
											:params="{type: 'guard'}"
										/>
									</div>
									<p class="text-xs text-muted-foreground">{{ t('check_model_hint') }}</p>
								</div>
								<div class="space-y-1.5">
									<ShadLabel>{{ t('categories') }}</ShadLabel>
									<SettingsGuardExampleList v-model="check.policy.categories" :placeholder="t('category_placeholder')" :empty="t('categories_empty')" test-id="guard-categories" />
									<p class="text-xs text-muted-foreground">{{ t('categories_hint') }}</p>
								</div>
							</template>
						</template>

						<template v-else-if="selected === 'match'">
							<div class="grid gap-2">
								<SettingsGuardChoiceCard
									v-for="action in ACTIONS"
									:key="action"
									:title="t(`action_${action}`)"
									:hint="t(`action_${action}_hint`)"
									:selected="actionType === action"
									:data-testid="`guard-action-${action}`"
									@click="chooseAction(action)"
								/>
							</div>
							<div v-if="matchNode?.type === 'route'" class="space-y-1.5" data-testid="guard-route-model">
								<ShadLabel>{{ t('route_model') }}</ShadLabel>
								<DefaultModelPicker
									v-model="matchNode.model_id"
									:disabled="!canEdit"
									:endpoint="adminModelsPath"
									:selected-model-endpoint="adminModelsPath"
									value-mode="uuid"
									:placeholder="t('route_model_none')"
									:params="{type: 'chat'}"
								/>
								<p class="text-xs text-muted-foreground">{{ t('route_model_hint') }}</p>
							</div>
							<template v-if="actionType === 'block'">
								<div class="space-y-1.5">
									<ShadLabel>{{ t('block_message') }}</ShadLabel>
									<ShadInput v-model="blockMessage" :placeholder="store.getTranslation('guard.blocked')" data-testid="guard-block-message" />
									<p class="text-xs text-muted-foreground">{{ t('block_message_hint') }}</p>
								</div>
								<label class="flex items-center justify-between gap-3 text-sm">
									<span>
										<span class="font-medium text-foreground">{{ t('show_reason') }}</span>
										<span class="block text-xs text-muted-foreground">{{ t('show_reason_hint') }}</span>
									</span>
									<ShadSwitch v-model:model-value="showReason" data-testid="guard-show-reason" />
								</label>
								<div class="space-y-1.5">
									<ShadLabel>{{ t('preview') }}</ShadLabel>
									<div class="space-y-0.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" data-testid="guard-block-preview">
										<p class="font-medium">{{ store.getTranslation('chat.guard_blocked_title') }}</p>
										<p>{{ blockMessage || store.getTranslation('guard.blocked') }}</p>
										<p v-if="showReason" class="text-xs opacity-80">{{ t('preview_reason') }}</p>
									</div>
								</div>
							</template>
							<div class="space-y-1.5">
								<ShadLabel>{{ t('mode') }}</ShadLabel>
								<div class="grid gap-2">
									<SettingsGuardChoiceCard
										v-for="mode in MODES"
										:key="mode"
										:title="store.getTranslation(`guard.settings.mode.${mode}`)"
										:hint="t(mode === 'enforce' ? 'enforce_on_hint' : 'enforce_off_hint')"
										:selected="form.mode === mode"
										:data-testid="`guard-mode-${mode}`"
										@click="form.mode = mode"
									/>
								</div>
							</div>
						</template>

						<template v-else-if="selected === 'error'">
							<p class="text-sm text-muted-foreground">{{ t('on_error_hint') }}</p>
							<div class="grid gap-2">
								<SettingsGuardChoiceCard :title="t('on_error_block')" :hint="t('on_error_block_hint')" :selected="errorBlocks" data-testid="guard-on-error-block" @click="setGuardNode(form, 'error', 'block')" />
								<SettingsGuardChoiceCard :title="t('on_error_allow')" :hint="t('on_error_allow_hint')" :selected="errorType === 'pass'" data-testid="guard-on-error-allow" @click="setGuardNode(form, 'error', 'pass')" />
								<SettingsGuardChoiceCard
									v-if="matchNode?.type === 'route'"
									:title="t('on_error_reroute')"
									:hint="t('on_error_reroute_hint')"
									:selected="errorType === 'route'"
									data-testid="guard-on-error-reroute"
									@click="setGuardNode(form, 'error', 'route', matchNode.model_id)"
								/>
							</div>
							<div class="space-y-1.5">
								<ShadLabel>{{ t('timeout') }}</ShadLabel>
								<ShadInput v-model.number="check.timeout_ms" type="number" min="100" max="30000" step="100" class="w-32" data-testid="guard-timeout" />
								<p class="text-xs text-muted-foreground">{{ t('timeout_hint') }}</p>
							</div>
						</template>
					</fieldset>
					</div>
				</div>

				<aside
					v-if="canTest && testOpen"
					class="absolute right-3 top-3 z-10 max-h-[calc(100%-1.5rem)] w-[23rem] max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl border border-border bg-card p-4 shadow-xl"
					data-testid="guard-test-window"
				>
					<div class="flex items-center justify-between gap-2">
						<h3 class="font-semibold text-foreground">{{ t('try_title') }}</h3>
						<ShadButton variant="ghost" size="icon" class="h-7 w-7" :aria-label="store.getTranslation('common.close')" @click="testOpen = false">
							<X class="h-4 w-4" />
						</ShadButton>
					</div>
					<p class="mb-3 text-xs text-muted-foreground">{{ t('test_hint') }}</p>
					<SettingsGuardTestPanel :draft="buildInput()" compact @result="showPath" />
				</aside>
			</div>

			<div v-if="currentTab === 'events'" class="min-h-0 flex-1 overflow-y-auto p-4">
				<SettingsGuardEventsTable :rule-id="ruleId" />
			</div>
		</template>

		<div
			class="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3"
			:class="selected && currentTab === 'rule' ? 'lg:pl-[var(--panel)]' : ''"
			:style="{'--panel': `${panelWidth + 24}px`}"
		>
			<div class="pointer-events-auto w-full max-w-xl">
				<SettingsSaveBar :form="settingsForm" />
			</div>
		</div>

		<ShadDialog :open="deleteOpen" @update:open="deleteOpen = $event">
			<ShadDialogContent>
				<ShadDialogHeader>
					<ShadDialogTitle>{{ t('delete_title') }}</ShadDialogTitle>
					<ShadDialogDescription>{{ t('delete_description') }}</ShadDialogDescription>
				</ShadDialogHeader>
				<ShadDialogFooter>
					<ShadButton variant="outline" @click="deleteOpen = false">{{ store.getTranslation('common.cancel') }}</ShadButton>
					<ShadButton variant="destructive" data-testid="guard-delete-confirm" @click="remove">{{ t('delete') }}</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	</div>
</template>

<script setup lang="ts">
import {ArrowLeft, Trash2, X} from 'lucide-vue-next';
import DefaultModelPicker from '~/components/settings/DefaultModelPicker.vue';
import type {GuardFlowStep} from '~/components/settings/guard/RuleFlow.vue';
import {useMainStore} from '~/stores';
import {useGuardStore} from '~/stores/guardStore';
import {ADMIN_GUARD_EDIT, ADMIN_GUARD_EVENTS_VIEW, ADMIN_GUARD_TEST} from '~/types/generated/permissions';
import type {AssignmentKind, AssignmentOption} from '~/types/assignments';
import type {FlowOutcome} from '~/types/generated/FlowOutcome';
import type {GuardRule} from '~/types/generated/GuardRule';
import type {GuardRuleInput} from '~/types/generated/GuardRuleInput';
import type {GuardSource} from '~/types/generated/GuardSource';
import type {GuardTestResponse} from '~/types/generated/GuardTestResponse';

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
const canEdit = computed(() => store.hasPermission(ADMIN_GUARD_EDIT));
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
	},
);

const lines = (value: string) => value.split('\n').map(line => line.trim()).filter(Boolean);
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
const {teams, users, presets, searchUsers, load: loadOptions, loadPresets} = useAssignmentOptions();
const assignmentPath = `/api/v1/admin/guard/rules/${ruleId}/assignments`;
const assignmentOptions = computed<AssignmentOption[]>(() => [{kind: 'everyone', id: null, label: ''}, ...teams.value, ...users.value]);
/** Keys are not offered, and models and presets are added with the model selector, which searches and filters them. */
const PICKED_ELSEWHERE: AssignmentKind[] = ['key', 'model', 'preset'];

async function addTarget(kind: 'model' | 'preset', id: string | null) {
	if (!id || assignmentTargets.value.some(target => target.kind === kind && target.id === id)) return;
	const model = kind === 'model' ? await useNuxtApp().$customFetch<{display_name: string}>(`${adminModelsPath}/${id}`).catch(() => null) : null;
	const label = model?.display_name ?? presets.value.find(preset => preset.id === id)?.label ?? '';
	stageAssignments([...assignmentTargets.value, {kind, id, label, inherited: false, owner: false, role: null}]);
}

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
		Object.assign(form, guardRuleToInput(await useNuxtApp().$customFetch<GuardRule>(`/api/v1/admin/guard/rules/${ruleId}`)));
		settingsForm.markSaved();
		if (!guardCheck(form)) notFound.value = true;
	} catch {
		notFound.value = true;
		loading.value = false;
		return;
	}
	try {
		await Promise.all([loadAssignments(assignmentPath), ...(canEdit.value ? [loadOptions(), loadPresets()] : [])]);
	} catch (e: any) {
		store.toast(store.getTranslation('guard.settings.load_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		loading.value = false;
	}
});
</script>
