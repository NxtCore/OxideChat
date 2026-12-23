<template>
	<component :is="DESIGNS[design]" v-if="design !== 'current'" v-bind="activity" data-testid="chat-activity" :data-live="live" @code-click="emit('code-click', $event)" />
</template>

<script setup lang="ts">
import {Bot, Brain, Database, FileText, Globe, Image, MessageSquareText, Search, Wrench} from 'lucide-vue-next';
import type {Component} from 'vue';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useModelStore} from '~/stores/modelStore';
import type {ChatMessage, SubagentStatus} from '~/types/chat';
import {formatDuration, parseJson, thoughtExcerpt, toolLabel, toolState, toolTarget, type ActivityProps, type ActivityState, type ActivityStep, type RawStep} from '~/utils/chatActivity';
import ActivityInspector from './ActivityInspector.vue';
import ActivityLog from './ActivityLog.vue';
import ActivitySentence from './ActivitySentence.vue';
import ActivitySheet from './ActivitySheet.vue';
import ActivityThread from './ActivityThread.vue';

const DESIGNS = {log: ActivityLog, thread: ActivityThread, sheet: ActivitySheet, inspector: ActivityInspector, sentence: ActivitySentence};

const props = withDefaults(defineProps<{steps: RawStep[]; live: boolean; message: ChatMessage; run?: number}>(), {run: 0});
const emit = defineEmits<{'code-click': [event: MouseEvent]}>();

const {design} = useChatDesign();
const text = useActivityText();
const store = useMainStore();
const chatStore = useChatStore();
const modelStore = useModelStore();
const {announce} = useLiveAnnouncer();

const TOOL_ICONS: [RegExp, Component][] = [
	[/image|photo|draw/i, Image],
	[/fetch|url|web|browse|http/i, Globe],
	[/search|find|lookup/i, Search],
	[/query|sql|database|usage|table/i, Database],
	[/file|read|doc|page/i, FileText],
];

const clock = reactive(new Map<string, {start: number; end: number | null}>());
const work = reactive({start: null as number | null, end: null as number | null});

const AGENT_STATES: Record<SubagentStatus, ActivityState> = {running: 'running', done: 'done', failed: 'failed', cancelled: 'stopped', interrupted: 'stopped', user_chat: 'done'};

function agentStep(step: Extract<RawStep, {kind: 'agent' | 'agent_result'}>): ActivityStep {
	const input = step.kind === 'agent' ? (parseJson(step.tool.input_args) ?? {}) : {};
	const output = step.kind === 'agent' ? (parseJson(step.tool.output) ?? {}) : {};
	const id: string | null = step.kind === 'agent' ? (output.agent_id ?? input.agent_id ?? null) : step.agentId;
	const live = id ? chatStore.subagentLive[id] : undefined;
	const listed = chatStore.subagents.find(agent => agent.id === id);
	const modelId = id ? chatStore.subagentModelId(id) : null;
	const error = step.kind === 'agent' ? step.tool.error : null;
	const status = step.kind === 'agent' ? (live?.status ?? step.savedResult?.status ?? (id ? chatStore.subagentStatus(id) : null) ?? (props.live ? 'running' : 'interrupted')) : step.status;
	const finished = live ? (live.finishedAt ?? nowMs.value) : listed?.finished_at ? Date.parse(listed.finished_at) : null;
	const started = live?.startedAt ?? (listed ? Date.parse(listed.created_at) : null);
	const name = live?.agent ?? output.agent ?? listed?.agent ?? (step.kind === 'agent_result' ? step.agent : store.getTranslation('subagents.card.agent'));
	const task = input.task ?? input.message ?? live?.task ?? '';
	const activity = status !== 'running' || !live?.activity ? null : live.activity === 'writing' ? store.getTranslation('subagents.card.writing') : store.getTranslation('subagents.card.using_tool', {tool: toolLabel(live.activity)});
	return {
		key: step.key,
		kind: 'agent',
		state: error ? 'failed' : AGENT_STATES[status],
		ms: started !== null && finished !== null ? Math.max(0, finished - started) : null,
		title: name,
		detail: activity ?? task,
		icon: Bot,
		tool: step.kind === 'agent' ? step.tool : undefined,
		agent: {id, name, task, activity, model: modelStore.models.find(model => model.id === modelId), result: live?.result ?? (step.kind === 'agent' ? (step.savedResult?.result ?? null) : step.result)},
	};
}

function isRunning(step: RawStep, index: number): boolean {
	if (!props.live) return false;
	if (step.kind === 'thought') return index === props.steps.length - 1;
	return step.kind === 'tool' && !step.tool.output && !step.tool.error;
}

watch(
	() => [props.live, ...props.steps.map((step, index) => `${step.key}:${isRunning(step, index)}`)].join(),
	() => {
		const now = Date.now();
		if (props.live && work.start === null) work.start = now;
		work.end = props.live || work.start === null ? null : now;
		props.steps.forEach((step, index) => {
			const entry = clock.get(step.key);
			if (isRunning(step, index)) {
				if (!entry) clock.set(step.key, {start: now, end: null});
			} else if (entry && entry.end === null) {
				entry.end = now;
			}
		});
	},
	{immediate: true}
);

const nowMs = useSharedSecondClock(() => props.live || chatStore.subagents.some(agent => chatStore.subagentLive[agent.id]?.status === 'running'));

const soleThought = computed(() => props.steps.length === 1 && props.steps[0]?.kind === 'thought');

function duration(step: RawStep): number | null {
	if (step.kind === 'tool' && step.tool.execution_ms != null) return step.tool.execution_ms;
	const entry = clock.get(step.key);
	if (entry) return Math.max(0, (entry.end ?? nowMs.value) - entry.start);
	return step.kind === 'thought' && soleThought.value ? props.message.usage_details.reasoning_latency_ms : null;
}

const steps = computed<ActivityStep[]>(() => {
	const started = new Set<string>();
	const views: ActivityStep[] = [];
	props.steps.forEach((step, index) => {
		if (step.kind === 'agent' || step.kind === 'agent_result') {
			const view = agentStep(step);
			if (step.kind === 'agent' && view.agent?.id) started.add(view.agent.id);
			if (step.kind === 'agent_result' && started.has(step.agentId)) return;
			views.push(view);
			return;
		}
		const state: ActivityState = isRunning(step, index) ? 'running' : step.kind === 'tool' ? toolState(step.tool, props.live) : 'done';
		const base = {key: step.key, kind: step.kind, state, ms: duration(step)};
		if (step.kind === 'tool') {
			views.push({...base, title: toolLabel(step.tool.tool_name), detail: toolTarget(step.tool.input_args), icon: TOOL_ICONS.find(([pattern]) => pattern.test(step.tool.tool_name))?.[1] ?? Wrench, tool: step.tool});
			return;
		}
		const title = step.kind === 'note' ? text('note') : text(state === 'running' ? 'thinking' : 'thought');
		views.push({...base, title, detail: thoughtExcerpt(step.text), icon: step.kind === 'note' ? MessageSquareText : Brain, html: step.html, blocks: step.blocks});
	});
	return views;
});

const activity = computed<ActivityProps>(() => {
	const total = work.start !== null ? (work.end ?? nowMs.value) - work.start : props.message.usage_details.latency_ms;
	const elapsed = total ? formatDuration(Math.max(0, total)) : null;
	const running = steps.value.filter(step => step.state === 'running' && step.kind !== 'thought');
	const names = running.map(step => step.title).join(', ');
	let title: string;
	if (props.live) title = running.length ? text(running.every(step => step.kind === 'agent') ? 'waiting_for' : 'running', {name: names}) : text('thinking');
	else if (soleThought.value) title = steps.value[0]?.ms ? text('thought_for', {time: formatDuration(steps.value[0].ms)}) : text('thought');
	else title = elapsed ? text('worked_for', {time: elapsed}) : text('worked');
	return {id: `${props.message.client_id ?? props.message.id}-${props.run}`, steps: steps.value, live: props.live, title, elapsed, failed: steps.value.filter(step => step.state === 'failed').length};
});

watch(
	() => steps.value.filter(step => step.kind !== 'thought').map(step => ({key: step.key, title: step.title, state: step.state})),
	(next, previous) => {
		for (const step of next) {
			if (previous.find(entry => entry.key === step.key)?.state !== 'running' || step.state === 'running') continue;
			const failed = step.state === 'failed';
			announce(`${step.title}: ${store.getTranslation(failed ? 'chat.tool_execution.failed' : 'chat.tool_execution.complete')}`, failed ? 'assertive' : 'polite');
		}
	}
);
</script>
