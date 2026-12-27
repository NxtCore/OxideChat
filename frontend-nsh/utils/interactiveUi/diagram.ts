import {asEnum, asString} from '../../../frontend/utils/interactiveUi/values';

export interface DiagramNodeLayout {
	id: string;
	x: number;
	y: number;
	badge: string;
	title: string;
	subtitle?: string;
	note?: string;
	tone?: 'accent' | 'danger';
}

export interface DiagramEdgeLayout {
	from: string;
	to: string;
	label?: string;
	tone?: 'danger';
	lit?: boolean;
}

interface RawDiagramNode {
	id: string;
	badge: string;
	title: string;
	subtitle?: string;
	note?: string;
	tone?: 'accent' | 'danger';
}

const MAX_DIAGRAM_NODES = 48;
const MAX_DIAGRAM_EDGES = 96;

function normalizeNodes(rawNodes: unknown): RawDiagramNode[] {
	if (!Array.isArray(rawNodes)) return [];
	const seen = new Set<string>();
	const out: RawDiagramNode[] = [];
	for (let i = 0; i < rawNodes.length && out.length < MAX_DIAGRAM_NODES; i++) {
		const item = rawNodes[i];
		if (typeof item === 'string' || typeof item === 'number') {
			const text = String(item).trim();
			if (!text || seen.has(text)) continue;
			seen.add(text);
			out.push({id: text, title: text, badge: ''});
		} else if (item && typeof item === 'object' && !Array.isArray(item)) {
			const rec = item as Record<string, unknown>;
			const id = asString(rec.id).trim() || `node-${i}`;
			if (seen.has(id)) continue;
			seen.add(id);
			const title = asString(rec.title) || asString(rec.label) || id;
			const badge = asString(rec.badge);
			const subtitle = asString(rec.subtitle) || undefined;
			const note = asString(rec.note) || undefined;
			const tone = rec.tone === 'accent' || rec.tone === 'danger' ? asEnum(rec.tone, ['accent', 'danger'] as const, 'accent') : undefined;
			const node: RawDiagramNode = {id, title, badge};
			if (subtitle) node.subtitle = subtitle;
			if (note) node.note = note;
			if (tone) node.tone = tone;
			out.push(node);
		}
	}
	return out;
}

function normalizeEdges(rawEdges: unknown, validIds: Set<string>): DiagramEdgeLayout[] {
	if (!Array.isArray(rawEdges)) return [];
	const out: DiagramEdgeLayout[] = [];
	for (let i = 0; i < rawEdges.length && out.length < MAX_DIAGRAM_EDGES; i++) {
		const item = rawEdges[i];
		if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
		const rec = item as Record<string, unknown>;
		const from = (asString(rec.from) || asString(rec.source)).trim();
		const to = (asString(rec.to) || asString(rec.target)).trim();
		if (!from || !to || !validIds.has(from) || !validIds.has(to)) continue;
		const label = asString(rec.label) || undefined;
		const edge: DiagramEdgeLayout = {from, to};
		if (label) edge.label = label;
		if (rec.tone === 'danger') edge.tone = 'danger';
		if (rec.lit === true) edge.lit = true;
		out.push(edge);
	}
	return out;
}

export function layoutDiagram(rawNodes: unknown, rawEdges: unknown, gapX = 270, gapY = 150): {nodes: DiagramNodeLayout[]; edges: DiagramEdgeLayout[]} {
	const rawList = normalizeNodes(rawNodes);
	if (rawList.length === 0) return {nodes: [], edges: []};
	const validIds = new Set(rawList.map(n => n.id));
	const edges = normalizeEdges(rawEdges, validIds);

	const outgoing = new Map<string, string[]>();
	const incoming = new Map<string, string[]>();
	for (const node of rawList) {
		outgoing.set(node.id, []);
		incoming.set(node.id, []);
	}
	for (const edge of edges) {
		outgoing.get(edge.from)!.push(edge.to);
		incoming.get(edge.to)!.push(edge.from);
	}

	const maxLayer = rawList.length - 1;
	const layers = new Map<string, number>();
	const roots = rawList.filter(n => incoming.get(n.id)!.length === 0).map(n => n.id);
	const starts = roots.length > 0 ? roots : [rawList[0]!.id];

	const visit = (id: string, depth: number, active: Set<string>) => {
		const prev = layers.get(id);
		if (prev !== undefined && prev >= depth) return;
		const bounded = Math.min(depth, maxLayer);
		layers.set(id, bounded);
		active.add(id);
		for (const next of outgoing.get(id) ?? []) {
			if (!active.has(next)) {
				visit(next, bounded + 1, active);
			}
		}
		active.delete(id);
	};

	for (const start of starts) {
		visit(start, 0, new Set());
	}
	for (const node of rawList) {
		if (!layers.has(node.id)) {
			visit(node.id, 0, new Set());
		}
	}

	const byLayer = new Map<number, RawDiagramNode[]>();
	for (const node of rawList) {
		const layer = layers.get(node.id) ?? 0;
		const list = byLayer.get(layer) ?? [];
		list.push(node);
		byLayer.set(layer, list);
	}

	const sortedLayerNums = [...byLayer.keys()].sort((a, b) => a - b);
	const positions = new Map<string, {x: number; y: number}>();

	for (const layerNum of sortedLayerNums) {
		const list = byLayer.get(layerNum)!;
		const weighted = list.map((node, idx) => {
			const parentXs = (incoming.get(node.id) ?? []).filter(pid => (layers.get(pid) ?? 0) < layerNum && positions.has(pid)).map(pid => positions.get(pid)!.x);
			const avg = parentXs.length > 0 ? parentXs.reduce((sum, x) => sum + x, 0) / parentXs.length : Number.POSITIVE_INFINITY;
			return {node, idx, avg};
		});
		weighted.sort((a, b) => {
			if (a.avg !== b.avg) {
				if (!Number.isFinite(a.avg)) return 1;
				if (!Number.isFinite(b.avg)) return -1;
				return a.avg - b.avg;
			}
			return a.idx - b.idx;
		});
		const half = (weighted.length - 1) / 2;
		weighted.forEach((entry, i) => {
			positions.set(entry.node.id, {
				x: (i - half) * gapX,
				y: layerNum * gapY,
			});
		});
	}

	const nodes: DiagramNodeLayout[] = rawList.map(node => {
		const pos = positions.get(node.id) ?? {x: 0, y: 0};
		return {...node, x: pos.x, y: pos.y};
	});

	return {nodes, edges};
}

export function diagramToMarkdown(props: Record<string, unknown>): string {
	const title = asString(props.title);
	const rawList = normalizeNodes(props.nodes);
	const validIds = new Set(rawList.map(n => n.id));
	const edges = normalizeEdges(props.edges, validIds);
	const byId = new Map(rawList.map(n => [n.id, n]));
	const lines: string[] = [];
	if (title) lines.push(`#### ${title}`);
	if (edges.length > 0) {
		const edgeLines = edges.map(edge => {
			const fromTitle = byId.get(edge.from)?.title ?? edge.from;
			const toTitle = byId.get(edge.to)?.title ?? edge.to;
			return edge.label ? `- ${fromTitle} -> ${toTitle} (${edge.label})` : `- ${fromTitle} -> ${toTitle}`;
		});
		lines.push(edgeLines.join('\n'));
	} else if (rawList.length > 0) {
		lines.push(rawList.map(n => `- ${n.title}`).join('\n'));
	}
	return lines.join('\n\n');
}
