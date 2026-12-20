<template>
	<div ref="root" class="h-full w-full bg-background" data-testid="flow-canvas">
		<ClientOnly>
			<VueFlow :nodes="flowNodes" :edges="flowEdges" :nodes-draggable="false" :nodes-connectable="false" :min-zoom="0.4" :max-zoom="1.5" @pane-ready="ready">
				<Background pattern-color="var(--border)" :gap="18" :size="1.5" />
				<template #node-block="{id, data}">
					<div class="relative" :data-testid="`flow-node-${id}`">
						<Handle type="target" :position="Position.Top" class="!opacity-0" />
						<button
							v-if="data.editable"
							type="button"
							class="absolute -left-3 -top-3 z-10 flex h-7 w-7 items-center justify-center rounded-full border bg-card text-muted-foreground shadow-sm transition-colors hover:border-primary hover:text-primary"
							:class="selected === id ? 'border-primary text-primary' : 'border-border'"
							:aria-label="editLabel"
							:title="editLabel"
							:data-testid="`flow-edit-${id}`"
							@click.stop="emit('edit', id)"
						>
							<Pencil class="h-3.5 w-3.5" />
						</button>
						<span
							v-if="data.badge"
							class="absolute -top-3 rounded-full border bg-card px-2 py-0.5 text-[10px] font-medium"
							:class="[
								data.editable ? 'left-6' : 'left-3',
								data.tone === 'accent' ? 'border-primary/50 text-primary' : data.tone === 'danger' ? 'border-destructive/50 text-destructive' : 'border-border text-muted-foreground',
							]"
						>
							{{ data.badge }}
						</span>
						<component
							:is="data.editable || selectable ? 'button' : 'div'"
							:type="data.editable || selectable ? 'button' : undefined"
							class="w-60 rounded-lg border bg-card px-4 pb-3 pt-4 text-left shadow-sm transition-colors"
							:class="[
								selected === id ? 'border-primary ring-2 ring-primary/30' : data.tone === 'accent' ? 'border-primary/50' : 'border-border',
								data.lit ? 'ring-2 ring-primary' : '',
								data.editable || selectable ? 'cursor-pointer hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring' : '',
							]"
							@click="data.editable ? emit('edit', id) : selectable ? emit('select', id) : undefined"
						>
							<p class="truncate text-sm font-medium" :class="data.missing ? 'text-destructive' : 'text-foreground'">{{ data.title }}</p>
							<p v-if="data.warning" class="truncate text-xs text-destructive">{{ data.warning }}</p>
							<p v-else-if="data.subtitle" class="truncate text-xs text-muted-foreground">{{ data.subtitle }}</p>
							<p v-if="data.note" class="mt-1.5 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{{ data.note }}</p>
						</component>
						<Handle type="source" :position="Position.Bottom" class="!opacity-0" />
					</div>
				</template>
			</VueFlow>
		</ClientOnly>
	</div>
</template>

<script setup lang="ts">
import {Handle, Position, VueFlow, type Edge, type Node, type VueFlowStore} from '@vue-flow/core';
import {Background} from '@vue-flow/background';
import '@vue-flow/core/dist/style.css';
import {Pencil} from 'lucide-vue-next';
import type {FlowCanvasEdge, FlowCanvasNode} from '~/utils/flow';

const props = defineProps<{
	nodes: FlowCanvasNode[];
	edges: FlowCanvasEdge[];
	/** The block whose settings are open. */
	selected?: string | null;
	editLabel?: string;
	selectable?: boolean;
}>();
const emit = defineEmits<{edit: [id: string]; select: [id: string]}>();

const root = ref<HTMLElement | null>(null);
let observer: ResizeObserver | undefined;

/** Shows the whole flow, and again whenever the canvas changes size (a window opening beside it). */
function ready(flow: VueFlowStore) {
	const fit = () => flow.fitView({maxZoom: 1, padding: 0.15});
	fit();
	observer = new ResizeObserver(fit);
	if (root.value) observer.observe(root.value);
}
onBeforeUnmount(() => observer?.disconnect());

const flowNodes = computed<Node[]>(() => {
	const reached = new Set(props.edges.filter(edge => edge.lit).map(edge => edge.to));
	return props.nodes.map(({id, x, y, ...data}) => ({id, type: 'block', position: {x, y}, data: {...data, lit: reached.has(id)}}));
});

const LINE = {stroke: 'var(--muted-foreground)', strokeWidth: 1.25};
const DANGER = {stroke: 'var(--destructive)', strokeWidth: 1.25, strokeDasharray: '4 3'};
const LIT = {stroke: 'var(--primary)', strokeWidth: 2.5};

const flowEdges = computed<Edge[]>(() =>
	props.edges.map(edge => {
		const danger = edge.tone === 'danger';
		return {
			id: `${edge.from}-${edge.to}-${edge.label ?? ''}`,
			source: edge.from,
			target: edge.to,
			type: 'smoothstep',
			style: edge.lit ? LIT : danger ? DANGER : LINE,
			animated: edge.lit,
			...(edge.label
				? {
						label: edge.label,
						labelStyle: {fill: danger ? 'var(--destructive)' : 'var(--muted-foreground)', fontSize: '10px', fontFamily: 'ui-monospace, monospace'},
						labelBgStyle: {fill: 'var(--card)', stroke: danger ? 'var(--destructive)' : 'var(--border)'},
						labelBgPadding: [6, 3],
						labelBgBorderRadius: 4,
					}
				: {}),
		} as Edge;
	}),
);
</script>
