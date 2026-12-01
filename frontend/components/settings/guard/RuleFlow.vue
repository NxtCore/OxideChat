<template>
	<FlowCanvas :nodes="nodes" :edges="edges" :selected="selected" :edit-label="t('edit')" @edit="emit('edit', $event as GuardFlowStep)" />
</template>

<script setup lang="ts">
import FlowCanvas from '~/components/flow/FlowCanvas.vue';
import {useMainStore} from '~/stores';
import type {FlowOutcome} from '~/types/generated/FlowOutcome';
import type {GuardRuleInput} from '~/types/generated/GuardRuleInput';
import type {FlowCanvasEdge, FlowCanvasNode} from '~/utils/flow';

/** The blocks of a guard rule: where messages come from, then the steps of its flow by what they are for. */
export type GuardFlowStep = 'source' | 'check' | FlowOutcome;

const props = defineProps<{
	rule: GuardRuleInput;
	/** Who and what the rule is assigned to, in words. */
	targets: string;
	selected: GuardFlowStep | null;
	/** The outcome a test ended with; its path lights up. */
	highlight: FlowOutcome | null;
}>();
const emit = defineEmits<{edit: [step: GuardFlowStep]}>();
const store = useMainStore();
const t = (key: string, args?: Record<string, string>) => store.getTranslation(`guard.settings.flow.${key}`, args);
const editor = (key: string) => store.getTranslation(`guard.settings.editor.${key}`);

const SOURCE_GAP = 170;

const nodes = computed<FlowCanvasNode[]>(() => {
	const rule = props.rule;
	const check = guardCheck(rule);
	const positions = layoutFlow(rule.flow);
	const at = (id: string | undefined) => positions[id ?? ''] ?? {x: 0, y: 0};
	const [match, noMatch, error] = [guardNode(rule, 'match'), guardNode(rule, 'no_match'), guardNode(rule, 'error')];
	const level = sensitivityOf(check.threshold);
	const blocks = match?.type === 'block';
	const action = guardActionOf(rule);
	return [
		{
			id: 'source',
			x: at(check.id).x,
			y: at(check.id).y - SOURCE_GAP,
			badge: t('source_badge'),
			title: rule.applies_to.map(source => store.getTranslation(`guard.settings.source.${source}`)).join(' · ') || t('no_sources'),
			missing: rule.applies_to.length === 0,
			subtitle: props.targets,
			editable: true,
		},
		{
			id: 'check',
			...at(check.id),
			badge: t('check_badge'),
			tone: 'accent',
			title: check.policy.description.trim() ? guardPolicySummary(rule) : t('no_policy'),
			missing: !check.policy.description.trim(),
			subtitle: t('sensitivity', {level: level ? editor(`sensitivity_${level}`) : check.threshold.toFixed(2)}),
			warning: check.model_id ? undefined : t('no_model'),
			editable: true,
		},
		{id: 'no_match', ...at(noMatch?.id), badge: t('end_badge'), title: t('pass_title')},
		{
			id: 'match',
			...at(match?.id),
			badge: t('then_badge'),
			tone: blocks ? 'danger' : undefined,
			title: editor(`action_${action}`),
			subtitle: match?.type === 'block' ? match.message || store.getTranslation('guard.blocked') : t(action === 'reroute' ? 'route_subtitle' : 'log_subtitle'),
			warning: match?.type === 'route' && !match.model_id ? t('no_route_model') : undefined,
			note: rule.mode === 'monitor' && action !== 'log_only' ? t('monitor_note') : undefined,
			editable: true,
		},
		{
			id: 'error',
			...at(error?.id),
			badge: t('error_badge'),
			tone: 'danger',
			title: editor(error?.type === 'block' ? 'on_error_block' : error?.type === 'route' ? 'on_error_reroute' : 'on_error_allow'),
			subtitle: t('timeout', {ms: String(check.timeout_ms)}),
			editable: true,
		},
	];
});

const edges = computed<FlowCanvasEdge[]>(() => [
	{from: 'source', to: 'check', lit: props.highlight !== null},
	// The match edge is drawn last so its label stays on top of the lines that cross it.
	...(['no_match', 'error', 'match'] as const).map(on => ({
		from: 'check',
		to: on,
		label: t(`edge_${on}`),
		tone: on === 'error' ? ('danger' as const) : undefined,
		lit: props.highlight === on,
	})),
]);
</script>
