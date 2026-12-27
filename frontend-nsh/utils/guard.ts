import {errorMessage} from './format';
import {flowNext} from '../../frontend/utils/flow';
import {useMainStore} from '../stores';
import type {GuardRuleInput} from '../../frontend/types/generated/GuardRuleInput';
import type {GuardRule} from '../../frontend/types/generated/GuardRule';
import type {GuardSource} from '../../frontend/types/generated/GuardSource';
import type {FlowGraph} from '../../frontend/types/generated/FlowGraph';
import type {FlowNode} from '../../frontend/types/generated/FlowNode';
import type {FlowOutcome} from '../../frontend/types/generated/FlowOutcome';

export const GUARD_TEMPLATES = ['credentials', 'internal', 'dangerous', 'personal_data'] as const;
export type GuardTemplate = (typeof GUARD_TEMPLATES)[number];

export const GUARD_SOURCES: GuardSource[] = ['web_chat', 'gateway'];

/** Sensitivity levels and the threshold each sets: the more sensitive, the lower the score that counts as a match. */
export const GUARD_SENSITIVITY = {low: 0.8, medium: 0.6, high: 0.4} as const;
export type GuardSensitivity = keyof typeof GUARD_SENSITIVITY;

export function sensitivityOf(threshold: number): GuardSensitivity | null {
	return (Object.entries(GUARD_SENSITIVITY).find(([, value]) => Math.abs(value - threshold) < 1e-9)?.[0] as GuardSensitivity) ?? null;
}

/** The reason the server gave for refusing a rule change, if any. */
export function guardErrorReason(error: any): string | undefined {
	return error?.data?.errors?.[0]?.details?.reason ?? error?.data?.details?.reason;
}

/** The translated reason a rule could not be saved or tested, else the server's message. */
export function guardErrorMessage(error: any, fallback: string): string {
	const reason = guardErrorReason(error);
	return reason ? useMainStore().getTranslation(`guard.error.${reason}`) : errorMessage(error, fallback);
}

export type GuardDecisionNode = Extract<FlowNode, {type: 'decision'}>;

/** A rule's check: the one decision step of its flow. */
export function guardCheck(rule: {flow: FlowGraph}): GuardDecisionNode {
	return rule.flow.nodes.find(node => node.type === 'decision') as GuardDecisionNode;
}

/** The step that follows the check's outcome `on`. */
export function guardNode(rule: {flow: FlowGraph}, on: FlowOutcome): FlowNode | undefined {
	const check = guardCheck(rule);
	return check ? flowNext(rule.flow, check.id, on) : undefined;
}

/** Swaps the step that follows the check's outcome `on` for another kind, keeping its place in the flow; a reroute step
 * sends requests to `modelId`. */
export function setGuardNode(rule: {flow: FlowGraph}, on: FlowOutcome, kind: 'block' | 'log' | 'pass' | 'route', modelId = '') {
	const check = guardCheck(rule);
	const current = guardNode(rule, on);
	if (!check) return;
	if (current?.type === kind) {
		if (current.type === 'route' && modelId) current.model_id = modelId;
		return;
	}
	let id = current?.id ?? on;
	const shared = !current || rule.flow.edges.filter(edge => edge.to === current.id).length > 1;
	if (shared) {
		for (let n = 2; rule.flow.nodes.some(node => node.id === id); n++) id = `${on}_${n}`;
	}
	const next: FlowNode =
		kind === 'block' ? {type: 'block', id, message: null, show_reason: true} : kind === 'route' ? {type: 'route', id, model_id: modelId} : {type: kind, id};
	if (shared) {
		rule.flow.nodes.push(next);
		const edge = rule.flow.edges.find(edge => edge.from === check.id && edge.on === on);
		if (edge) edge.to = id;
		else rule.flow.edges.push({from: check.id, to: id, on});
		return;
	}
	rule.flow.nodes = rule.flow.nodes.map(node => (node.id === id ? next : node));
}

/** What a rule does on a match: block, reroute or only log. */
export function guardActionOf(rule: {flow: FlowGraph}): 'block' | 'reroute' | 'log_only' {
	const type = guardNode(rule, 'match')?.type;
	return type === 'block' ? 'block' : type === 'route' ? 'reroute' : 'log_only';
}

/** A new rule: observing only, blocking on a match and when its check fails once enforced. */
export function emptyGuardRule(): GuardRuleInput {
	return {
		name: '',
		description: undefined,
		enabled: true,
		mode: 'monitor',
		priority: 0,
		flow: {
			v: 1,
			nodes: [
				{
					type: 'decision',
					id: 'check',
					model_id: '',
					policy: {description: '', positive_examples: [], negative_examples: [], categories: []},
					threshold: GUARD_SENSITIVITY.medium,
					timeout_ms: 3000,
					context_messages: 3,
				},
				{type: 'block', id: 'match', message: null, show_reason: true},
				{type: 'pass', id: 'no_match'},
				{type: 'block', id: 'error', message: null, show_reason: true},
			],
			edges: [
				{from: 'check', to: 'match', on: 'match'},
				{from: 'check', to: 'no_match', on: 'no_match'},
				{from: 'check', to: 'error', on: 'error'},
			],
		},
		applies_to: [...GUARD_SOURCES],
	};
}

export function guardRuleToInput(rule: GuardRule): GuardRuleInput {
	return {
		name: rule.name,
		description: rule.description ?? undefined,
		enabled: rule.enabled,
		mode: rule.mode,
		priority: rule.priority,
		flow: JSON.parse(JSON.stringify(rule.flow)),
		applies_to: [...rule.applies_to],
		version: rule.version,
	};
}

/** The first line of a rule's policy, to name what it catches in one sentence. */
export function guardPolicySummary(rule: Pick<GuardRule, 'flow' | 'name'>): string {
	const description = guardCheck(rule)?.policy.description.trim() ?? '';
	const first = description.split(/\n|(?<=\.)\s/)[0]?.replace(/\.$/, '') ?? '';
	return first.length > 0 && first.length <= 80 ? first : rule.name;
}
