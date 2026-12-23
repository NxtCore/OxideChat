<template>
	<component :is="STYLES[chatStyle]" v-bind="activity" data-testid="chat-activity" :data-live="live" @code-click="emit('code-click', $event)" />
</template>

<script setup lang="ts">
import {Bot, Brain, Database, FileText, Globe, Image, MessageSquareText, Search, Wrench} from 'lucide-vue-next';
import type {Component} from 'vue';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useModelStore} from '~/stores/modelStore';
import type {ChatMessage, SubagentStatus} from '~/types/chat';
import type {ChatStyle} from '~/types/generated/ChatStyle';
import {formatDuration, parseJson, thoughtExcerpt, toolLabel, toolState, toolTarget, type ActivityProps, type ActivityState, type ActivityStep, type RawStep} from '~/utils/chatActivity';
import ActivityInspector from './ActivityInspector.vue';
import ActivityLog from './ActivityLog.vue';
import ActivityThread from './ActivityThread.vue';

const STYLES: Record<ChatStyle, Component> = {log: ActivityLog, thread: ActivityThread, inspector: ActivityInspector};

const props = defineProps<{
	chatStyle: ChatStyle;
	steps: RawStep[];
	/** The answer is still being written. */
	streaming: boolean;
	/** Nothing follows this run of work yet. */
	last: boolean;
	/** The only run of work of its answer, so the times saved for the answer are its own. */
	only: boolean;
	message: ChatMessage;
	run: number;
}>();
const emit = defineEmits<{'code-click': [event: MouseEvent]}>();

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

type AgentStep = Extract<RawStep, {kind: 'agent'}>;

function agentId(step: AgentStep): string | null {
	return parseJson(step.tool.output)?.agent_id ?? parseJson(step.tool.input_args)?.agent_id ?? null;
}

function agentStatus(step: AgentStep): SubagentStatus | null {
	const id = agentId(step);
	if (step.tool.error) return 'failed';
	if (!id) return null;
	return chatStore.subagentLive[id]?.status ?? step.savedResult?.status ?? chatStore.subagentStatus(id);
}

/** Work goes on while nothing follows it, or while a subagent it started still runs behind the text that follows. */
const live = computed(() => props.streaming && (props.last || props.steps.some(step => step.kind === 'agent' && agentStatus(step) === 'running')));

function agentStep(step: AgentStep | Extract<RawStep, {kind: 'agent_result'}>): ActivityStep {
	const input = step.kind === 'agent' ? (parseJson(step.tool.input_args) ?? {}) : {};
	const output = step.kind === 'agent' ? (parseJson(step.tool.output) ?? {}) : {};
	const id = step.kind === 'agent' ? agentId(step) : step.agentId;
	const watched = id ? chatStore.subagentLive[id] : undefined;
	const listed = chatStore.subagents.find(agent => agent.id === id);
	const modelId = id ? chatStore.subagentModelId(id) : null;
	const status = step.kind === 'agent' ? (agentStatus(step) ?? (live.value ? 'running' : 'interrupted')) : step.status;
	const state = AGENT_STATES[status];
	const finished = watched ? (watched.finishedAt ?? nowMs.value) : listed?.finished_at ? Date.parse(listed.finished_at) : null;
	const started = watched?.startedAt ?? (listed ? Date.parse(listed.created_at) : null);
	const name = watched?.agent ?? output.agent ?? listed?.agent ?? (step.kind === 'agent_result' ? step.agent : store.getTranslation('subagents.card.agent'));
	const task = input.task ?? input.message ?? watched?.task ?? '';
	const result = watched?.result ?? (step.kind === 'agent' ? (step.savedResult?.result ?? null) : step.result);
	const activity = status !== 'running' || !watched?.activity ? null : watched.activity === 'writing' ? store.getTranslation('subagents.card.writing') : store.getTranslation('subagents.card.using_tool', {tool: toolLabel(watched.activity)});
	return {
		key: step.key,
		kind: 'agent',
		state,
		status: state === 'failed' || state === 'stopped' ? store.getTranslation(`subagents.status.${status}`) : started !== null && finished !== null ? formatDuration(finished - started) : '',
		title: name,
		detail: task || result || '',
		icon: Bot,
		tool: step.kind === 'agent' ? step.tool : undefined,
		agent: {id, name, task, activity, model: modelStore.models.find(model => model.id === modelId), result},
	};
}

function isRunning(step: RawStep, index: number): boolean {
	if (!live.value) return false;
	if (step.kind === 'thought') return props.last && index === props.steps.length - 1;
	return step.kind === 'tool' && toolState(step.tool, true) === 'running';
}

watch(
	() => [live.value, ...props.steps.map((step, index) => `${step.key}:${isRunning(step, index)}`)].join(),
	() => {
		const now = Date.now();
		if (live.value && work.start === null) work.start = now;
		work.end = live.value || work.start === null ? null : now;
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

const nowMs = useSharedSecondClock(() => live.value || chatStore.subagents.some(agent => chatStore.subagentLive[agent.id]?.status === 'running'));

const soleThought = computed(() => props.steps.length === 1 && props.steps[0]?.kind === 'thought');

function duration(step: RawStep): number | null {
	if (step.kind === 'tool' && step.tool.execution_ms != null) return step.tool.execution_ms;
	const entry = clock.get(step.key);
	if (entry) return Math.max(0, (entry.end ?? nowMs.value) - entry.start);
	return step.kind === 'thought' && soleThought.value ? props.message.usage_details.reasoning_latency_ms : null;
}

const steps = computed<ActivityStep[]>(() => {
	const views: ActivityStep[] = [];
	props.steps.forEach((step, index) => {
		if (step.kind === 'agent' || step.kind === 'agent_result') {
			views.push(agentStep(step));
			return;
		}
		const state: ActivityState = isRunning(step, index) ? 'running' : step.kind === 'tool' ? toolState(step.tool, live.value) : 'done';
		const ms = duration(step);
		const status = state === 'failed' ? store.getTranslation('chat.tool_execution.failed') : state === 'stopped' ? store.getTranslation('chat.activity.stopped') : ms ? formatDuration(ms) : '';
		const base = {key: step.key, kind: step.kind, state, status};
		if (step.kind === 'tool') {
			views.push({...base, title: toolLabel(step.tool.tool_name), detail: toolTarget(step.tool.input_args), icon: TOOL_ICONS.find(([pattern]) => pattern.test(step.tool.tool_name))?.[1] ?? Wrench, tool: step.tool});
			return;
		}
		const title = step.kind === 'note' ? '' : store.getTranslation(state === 'running' ? 'chat.activity.thinking' : 'chat.activity.thought');
		views.push({...base, title, detail: thoughtExcerpt(step.text), icon: step.kind === 'note' ? MessageSquareText : Brain, html: step.html, blocks: step.blocks});
	});
	return views;
});

const activity = computed<ActivityProps>(() => {
	const total = work.start !== null ? (work.end ?? nowMs.value) - work.start : props.only ? props.message.usage_details.latency_ms : null;
	const elapsed = total ? formatDuration(Math.max(0, total)) : null;
	const running = steps.value.filter(step => step.state === 'running' && step.kind !== 'thought');
	const names = running.map(step => step.title).join(', ');
	let title: string;
	if (live.value) title = running.length ? store.getTranslation(running.every(step => step.kind === 'agent') ? 'chat.activity.waiting_for' : 'chat.activity.running', {name: names}) : store.getTranslation('chat.activity.thinking');
	else if (soleThought.value) title = steps.value[0]?.status ? store.getTranslation('chat.activity.thought_for', {time: steps.value[0].status}) : store.getTranslation('chat.activity.thought');
	else if (elapsed) title = store.getTranslation('chat.activity.worked_for', {time: elapsed});
	else title = steps.value.length === 1 ? store.getTranslation('chat.activity.step') : store.getTranslation('chat.activity.steps', {count: String(steps.value.length)});
	return {id: `${props.message.client_id ?? props.message.id}-${props.run}`, steps: steps.value, live: live.value, title, elapsed, failed: steps.value.filter(step => step.state === 'failed').length};
});

watch(
	() => steps.value.filter(step => step.kind !== 'thought').map(step => ({key: step.key, title: step.title, state: step.state, status: step.status})),
	(next, previous) => {
		for (const step of next) {
			if (previous.find(entry => entry.key === step.key)?.state !== 'running' || step.state === 'running') continue;
			announce(`${step.title}: ${step.state === 'done' ? store.getTranslation('chat.tool_execution.complete') : step.status}`, step.state === 'failed' ? 'assertive' : 'polite');
		}
	}
);
</script>
