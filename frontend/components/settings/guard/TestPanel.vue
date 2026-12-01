<template>
	<div class="space-y-4" data-testid="guard-test-panel">
		<div :class="compact ? '' : 'rounded-lg border border-border bg-card p-4'">
			<SettingsRow :label="t('prompt')" :hint="compact ? undefined : t('prompt_hint')" stacked>
				<ShadTextarea v-model="prompt" :rows="compact ? 3 : 4" :placeholder="t('prompt_placeholder')" data-testid="guard-test-prompt" />
			</SettingsRow>
			<SettingsRow v-if="!compact" :label="t('system_prompt')" :hint="t('system_prompt_hint')" stacked>
				<ShadTextarea v-model="systemPrompt" rows="2" data-testid="guard-test-system-prompt" />
			</SettingsRow>
			<div class="grid gap-4 border-b border-border py-4" :class="compact ? '' : 'sm:grid-cols-3'">
				<div v-if="!draft" class="space-y-1.5">
					<ShadLabel>{{ t('rules') }}</ShadLabel>
					<ShadSelect v-model="ruleChoice">
						<ShadSelectTrigger data-testid="guard-test-rules"><ShadSelectValue /></ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem value="all">{{ t('rules_all') }}</ShadSelectItem>
							<ShadSelectItem v-for="rule in guardStore.rules" :key="rule.id" :value="rule.id">{{ rule.name }}</ShadSelectItem>
						</ShadSelectContent>
					</ShadSelect>
				</div>
				<div class="space-y-1.5">
					<ShadLabel>{{ t('source') }}</ShadLabel>
					<ShadSelect v-model="source">
						<ShadSelectTrigger data-testid="guard-test-source"><ShadSelectValue /></ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem v-for="option in GUARD_SOURCES" :key="option" :value="option">{{ store.getTranslation(`guard.settings.source.${option}`) }}</ShadSelectItem>
						</ShadSelectContent>
					</ShadSelect>
				</div>
				<div v-if="!draft && ruleChoice === 'all' && users.length > 0" class="space-y-1.5">
					<ShadLabel>{{ t('subject') }}</ShadLabel>
					<ShadSelect v-model="subjectUser">
						<ShadSelectTrigger data-testid="guard-test-subject"><ShadSelectValue /></ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem value="none">{{ t('subject_none') }}</ShadSelectItem>
							<ShadSelectItem v-for="user in users" :key="user.id ?? ''" :value="user.id ?? ''">{{ user.label }}</ShadSelectItem>
						</ShadSelectContent>
					</ShadSelect>
				</div>
			</div>
			<div class="flex flex-wrap items-center justify-between gap-3 pt-4">
				<label v-if="!compact" class="flex items-center gap-2 text-sm text-muted-foreground">
					<ShadSwitch v-model:model-value="includeMonitor" data-testid="guard-test-include-monitor" />
					{{ t('include_monitor') }}
				</label>
				<ShadButton :class="compact ? 'w-full' : ''" :disabled="running || !prompt.trim()" data-testid="guard-test-run" @click="run">
					<Loader2 v-if="running" class="h-4 w-4 animate-spin" />
					<FlaskConical v-else class="h-4 w-4" />
					{{ t('run') }}
				</ShadButton>
			</div>
			<p class="mt-2 text-xs text-muted-foreground">{{ t('cost_note') }}</p>
		</div>

		<template v-if="result">
			<div class="flex items-start gap-3 rounded-lg border p-4" :class="outcomeClass" data-testid="guard-test-outcome" :data-action="result.outcome.action ?? 'pass'">
				<component :is="outcomeIcon" class="mt-0.5 h-5 w-5 shrink-0" />
				<div class="min-w-0 space-y-1">
					<p class="font-medium">{{ outcomeTitle }}</p>
					<p v-if="result.outcome.message" class="text-sm" data-testid="guard-test-message">{{ result.outcome.message }}</p>
					<p class="text-xs opacity-80">{{ store.getTranslation('guard.settings.test.latency', {ms: String(result.latency_ms)}) }}</p>
				</div>
			</div>

			<p v-if="result.results.length === 0" class="text-sm text-muted-foreground">{{ t('no_rules') }}</p>
			<div v-for="row in result.results" :key="row.rule_id" class="rounded-lg border border-border bg-card p-4" data-testid="guard-test-result" :data-matched="row.matched">
				<div class="flex flex-wrap items-center gap-2">
					<span class="font-medium text-foreground">{{ row.rule_name }}</span>
					<span class="rounded-full px-2 py-0.5 text-xs" :class="row.mode === 'enforce' ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'">{{ store.getTranslation(`guard.settings.mode.${row.mode}`) }}</span>
					<span v-if="row.matched" class="rounded-full bg-destructive/10 px-2 py-0.5 text-xs text-destructive">{{ t('matched') }}</span>
					<span v-if="row.label" class="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{{ row.label }}</span>
					<span class="ml-auto text-xs text-muted-foreground">{{ row.latency_ms }} ms</span>
				</div>
				<SettingsGuardScoreBar v-if="row.score !== null" class="mt-3" :score="row.score" :threshold="row.threshold" />
				<p v-if="row.reason" class="mt-2 text-sm text-muted-foreground" data-testid="guard-test-reason">{{ row.reason }}</p>
				<p v-if="row.error" class="mt-2 text-sm text-destructive">{{ row.error }}</p>
				<p v-if="row.strategy" class="mt-2 text-xs text-muted-foreground">{{ t(`strategy.${row.strategy}`) }}</p>
			</div>
		</template>
	</div>
</template>

<script setup lang="ts">
import {CircleCheck, Eye, FlaskConical, Loader2, ShieldX, Shuffle} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useGuardStore} from '~/stores/guardStore';
import {ADMIN_GUARD_VIEW} from '~/types/generated/permissions';
import type {GuardRuleInput} from '~/types/generated/GuardRuleInput';
import type {GuardSource} from '~/types/generated/GuardSource';
import type {GuardTestRequest} from '~/types/generated/GuardTestRequest';
import type {GuardTestResponse} from '~/types/generated/GuardTestResponse';

const props = defineProps<{
	/** Tests this unsaved rule instead of the stored ones. */
	draft?: GuardRuleInput;
	/** Fewer inputs, to sit beside the editor. */
	compact?: boolean;
}>();
const emit = defineEmits<{result: [result: GuardTestResponse]}>();

const store = useMainStore();
const guardStore = useGuardStore();
const t = (key: string) => store.getTranslation(`guard.settings.test.${key}`);
const {users, searchUsers} = useAssignmentOptions();

const prompt = ref('');
const systemPrompt = ref('');
const source = ref<GuardSource>('web_chat');
const ruleChoice = ref('all');
const subjectUser = ref('none');
const includeMonitor = ref(true);
const running = ref(false);
const result = ref<GuardTestResponse | null>(null);

onMounted(() => {
	if (props.draft) return;
	if (store.hasPermission(ADMIN_GUARD_VIEW)) guardStore.ensureRules().catch(() => {});
	searchUsers().catch(() => {});
});

const outcomeClass = computed(() => {
	const action = result.value?.outcome.action;
	if (action === 'block') return 'border-destructive/40 bg-destructive/10 text-destructive';
	if (action === 'log_only' || action === 'reroute') return 'border-primary/30 bg-primary/5 text-foreground';
	return 'border-border bg-card text-foreground';
});
const outcomeIcon = computed(() => ({block: ShieldX, log_only: Eye, reroute: Shuffle})[result.value?.outcome.action ?? ''] ?? CircleCheck);
const outcomeTitle = computed(() => {
	const outcome = result.value?.outcome;
	if (!outcome?.action) return t('outcome.pass');
	return store.getTranslation(`guard.settings.test.outcome.${outcome.action}`, {rule: outcome.rule_name ?? ''});
});

async function run() {
	running.value = true;
	const body: GuardTestRequest = {
		messages: [{role: 'user', content: prompt.value}],
		...(systemPrompt.value.trim() ? {system_prompt: systemPrompt.value} : {}),
		...(!props.draft && ruleChoice.value === 'all' && subjectUser.value !== 'none' ? {subject: {user_id: subjectUser.value}} : {}),
		source: source.value,
		rules: props.draft ? {draft: props.draft} : ruleChoice.value === 'all' ? 'all' : {ids: [ruleChoice.value]},
		include_monitor: includeMonitor.value,
	};
	try {
		result.value = await useNuxtApp().$customFetch<GuardTestResponse>('/api/v1/admin/guard/test', {method: 'POST', body});
		emit('result', result.value);
	} catch (e: any) {
		store.toast(t('error'), {type: 'error', description: guardErrorMessage(e, '')});
	} finally {
		running.value = false;
	}
}
</script>
