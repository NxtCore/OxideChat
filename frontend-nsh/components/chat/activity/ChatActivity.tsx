import {useEmit, Dynamic} from '../../../lib/vue';
import {Bot, Brain, Database, FileText, Globe, Image, MessageSquareText, Search, Wrench} from '../../../lib/icons';
import type {Component} from '../../../lib/vue';
import {useMainStore} from '../../../stores';
import {useChatStore} from '../../../stores/chatStore';
import {useModelStore} from '../../../stores/modelStore';
import type {ChatMessage, SubagentStatus} from '../../../../frontend/types/chat';
import type {ChatStyle} from '../../../../frontend/types/generated/ChatStyle';
import {
	formatDuration,
	isSoleThought,
	parseJson,
	thoughtExcerpt,
	toolLabel,
	toolState,
	toolTarget,
	type ActivityProps,
	type ActivityState,
	type ActivityStep,
	type RawStep,
} from '../../../utils/chatActivity';
import ActivityInspector from './ActivityInspector';
import ActivityLog from './ActivityLog';
import ActivityThread from './ActivityThread';
import {useLiveAnnouncer} from '../../../composables/useLiveAnnouncer';
import {reactive, computed, watch} from '../../../lib/vue';
import {useSharedSecondClock} from '../../../composables/useSharedSecondClock';
import type {ComponentProps} from '../../../lib/vue';

type AgentStep = Extract<RawStep, {kind: 'agent'}>;

export default function ChatActivity(
	props: {
		chatStyle: ChatStyle;
		steps: RawStep[];
		streaming: boolean;
		last: boolean;
		only: boolean;
		message: ChatMessage;
		run: number;
	} & ComponentProps
) {
	const STYLES: Record<ChatStyle, Component> = {log: ActivityLog, thread: ActivityThread, inspector: ActivityInspector};

	const emit = useEmit(props);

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

	const AGENT_STATES: Record<SubagentStatus, ActivityState> = {
		running: 'running',
		done: 'done',
		failed: 'failed',
		cancelled: 'stopped',
		interrupted: 'stopped',
		user_chat: 'done',
	};

	function agentStatus(step: AgentStep): SubagentStatus | null {
		if (step.tool.error) return 'failed';
		if (!step.agentId) return null;
		return step.savedResult?.status ?? chatStore.subagentStatus(step.agentId);
	}

	const live = computed(() => props.streaming && (props.last || props.steps.some(step => step.kind === 'agent' && agentStatus(step) === 'running')));

	function agentStep(step: AgentStep | Extract<RawStep, {kind: 'agent_result'}>): ActivityStep {
		const call =
			step.kind === 'agent'
				? {
						tool: step.tool,
						input: parseJson(step.tool.input_args) ?? {},
						name: parseJson(step.tool.output)?.agent,
						status: agentStatus(step) ?? (live.value ? 'running' : 'interrupted'),
						result: step.savedResult?.result,
					}
				: {tool: undefined, input: {}, name: step.agent, status: step.status, result: step.result};
		const id = step.agentId;
		const watched = id && call.result === undefined && !call.tool?.error ? chatStore.subagentLive[id] : undefined;
		const runs = chatStore.messages
			.flatMap(message => (Array.isArray(message.content_parts) ? message.content_parts : []))
			.filter(part => part.type === 'agent_result' && part.agent_id === id).length;
		const listed = chatStore.subagents.find(agent => agent.id === id);
		const modelId = id ? chatStore.subagentModelId(id) : null;
		const state = AGENT_STATES[call.status];
		const name = watched?.agent ?? call.name ?? listed?.agent ?? store.getTranslation('subagents.card.agent');
		const task = call.input.task ?? call.input.message ?? watched?.task ?? '';
		const result = watched?.result ?? call.result ?? null;

		const started = watched?.startedAt ?? (listed && runs <= 1 ? Date.parse(listed.created_at) : null);
		let finished = listed?.finished_at ? Date.parse(listed.finished_at) : null;
		if (watched) finished = watched.finishedAt ?? nowMs.value;
		let status = started !== null && finished !== null ? formatDuration(finished - started) : '';
		if (state === 'failed' || state === 'stopped') status = store.getTranslation(`subagents.status.${call.status}`);

		let activity: string | null = null;
		if (call.status === 'running' && watched?.activity) {
			activity =
				watched.activity === 'writing'
					? store.getTranslation('subagents.card.writing')
					: store.getTranslation('subagents.card.using_tool', {tool: toolLabel(watched.activity)});
		}

		return {
			key: step.key,
			kind: 'agent',
			state,
			status,
			title: name,
			detail: task || result || '',
			icon: Bot,
			tool: call.tool,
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

	const nowMs = useSharedSecondClock(() => props.streaming || live.value || chatStore.subagents.some(agent => chatStore.subagentLive[agent.id]?.status === 'running'));

	function duration(step: RawStep): number | null {
		if (step.kind === 'tool' && step.tool.execution_ms != null) return step.tool.execution_ms;
		if (step.kind === 'thought' && isSoleThought(props.steps) && props.message.usage_details.reasoning_latency_ms != null)
			return props.message.usage_details.reasoning_latency_ms;
		const entry = clock.get(step.key);
		if (entry) return Math.max(0, (entry.end ?? nowMs.value) - entry.start);
		return null;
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
			const status =
				state === 'failed'
					? store.getTranslation('chat.tool_execution.failed')
					: state === 'stopped'
						? store.getTranslation('chat.activity.stopped')
						: ms
							? formatDuration(ms)
							: '';
			const base = {key: step.key, kind: step.kind, state, status};
			if (step.kind === 'tool') {
				views.push({
					...base,
					title: toolLabel(step.tool.tool_name),
					detail: toolTarget(step.tool.input_args),
					icon: TOOL_ICONS.find(([pattern]) => pattern.test(step.tool.tool_name))?.[1] ?? Wrench,
					tool: step.tool,
				});
				return;
			}
			const title = step.kind === 'note' ? '' : store.getTranslation(state === 'running' ? 'chat.activity.thinking' : 'chat.activity.thought');
			views.push({...base, title, detail: thoughtExcerpt(step.text), icon: step.kind === 'note' ? MessageSquareText : Brain, html: step.html, blocks: step.blocks});
		});
		return views;
	});

	const activity = computed<ActivityProps>(() => {
		const turnMs = props.streaming ? nowMs.value - Date.parse(props.message.created_at) : props.only ? props.message.usage_details.latency_ms : null;
		const elapsed = turnMs !== null && (live.value || props.only) ? formatDuration(Math.max(0, turnMs)) : null;
		const running = steps.value.filter(step => step.state === 'running' && step.kind !== 'thought');
		const names = running.map(step => step.title).join(', ');
		let title: string;
		if (live.value)
			title = running.length
				? store.getTranslation(running.every(step => step.kind === 'agent') ? 'chat.activity.waiting_for' : 'chat.activity.running', {name: names})
				: store.getTranslation('chat.activity.thinking');
		else if (isSoleThought(props.steps))
			title = steps.value[0]?.status
				? store.getTranslation('chat.activity.thought_for', {time: steps.value[0].status})
				: store.getTranslation('chat.activity.thought');
		else if (elapsed) title = store.getTranslation('chat.activity.worked_for', {time: elapsed});
		else
			title =
				steps.value.length === 1 ? store.getTranslation('chat.activity.step') : store.getTranslation('chat.activity.steps', {count: String(steps.value.length)});
		return {
			id: `${props.message.client_id ?? props.message.id}-${props.run}`,
			steps: steps.value,
			live: live.value,
			title,
			elapsed,
			failed: steps.value.filter(step => step.state === 'failed').length,
		};
	});

	watch(
		() => steps.value.filter(step => step.kind !== 'thought').map(step => ({key: step.key, title: step.title, state: step.state, status: step.status})),
		(next, previous) => {
			for (const step of next) {
				if (previous.find(entry => entry.key === step.key)?.state !== 'running' || step.state === 'running') continue;
				announce(
					`${step.title}: ${step.state === 'done' ? store.getTranslation('chat.tool_execution.complete') : step.status}`,
					step.state === 'failed' ? 'assertive' : 'polite'
				);
			}
		}
	);

	return (
		<Dynamic
			is={STYLES[props.chatStyle]}
			{...activity.value}
			testID='chat-activity'
			data-live={live.value}
			onContentClick={($event: any) => {
				emit('content-click', $event);
			}}
		/>
	);
}
