import type {FlowGraph} from '~/types/generated/FlowGraph';
import type {FlowNode} from '~/types/generated/FlowNode';
import type {FlowOutcome} from '~/types/generated/FlowOutcome';

/** A block as `FlowCanvas` draws it. */
export interface FlowCanvasNode {
	id: string;
	x: number;
	y: number;
	badge: string;
	title: string;
	subtitle?: string;
	note?: string;
	/** Shown in place of the subtitle, as something that still has to be set. */
	warning?: string;
	tone?: 'accent' | 'danger';
	/** Something is still missing here; the title is shown as a warning. */
	missing?: boolean;
	/** Shows the edit button. */
	editable?: boolean;
}

export interface FlowCanvasEdge {
	from: string;
	to: string;
	label?: string;
	tone?: 'danger';
	/** Highlights the edge as the path a run took. */
	lit?: boolean;
}

/** The outcomes of a decision, in the order their branches are drawn from left to right. */
export const FLOW_OUTCOMES: FlowOutcome[] = ['no_match', 'match', 'error'];

/** The step `from` continues at after `on`. */
export function flowNext(flow: FlowGraph, from: string, on: FlowOutcome): FlowNode | undefined {
	const to = flow.edges.find(edge => edge.from === from && edge.on === on)?.to;
	return flow.nodes.find(node => node.id === to);
}

/** The step a run starts at: the one no edge leads to. */
export function flowEntry(flow: FlowGraph): FlowNode | undefined {
	return flow.nodes.find(node => flow.edges.every(edge => edge.to !== node.id));
}

/** Where each step is drawn: a tree from the top, every end in its own column and each step centred above its branches. */
export function layoutFlow(flow: FlowGraph, gapX = 290, gapY = 180): Record<string, {x: number; y: number}> {
	const positions: Record<string, {x: number; y: number}> = {};
	let column = 0;
	const place = (id: string, depth: number): number => {
		const placed = positions[id];
		if (placed) return placed.x;
		const position = (positions[id] = {x: 0, y: depth * gapY});
		const branches = FLOW_OUTCOMES.map(on => flowNext(flow, id, on)).filter(node => node !== undefined);
		const xs = branches.map(node => place(node.id, depth + 1));
		position.x = xs.length > 0 ? (Math.min(...xs) + Math.max(...xs)) / 2 : column++ * gapX;
		return position.x;
	};
	const entry = flowEntry(flow);
	if (entry) place(entry.id, 0);
	return positions;
}
