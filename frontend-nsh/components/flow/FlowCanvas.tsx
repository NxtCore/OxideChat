import {View, Text} from 'nsh';
import {useEmit, Dynamic} from '../../lib/vue';
import {dom, ResizeObserver} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import {Handle, Position, VueFlow, type Edge, type Node, type VueFlowStore} from '../../lib/flow';
import {Background} from '../../lib/flow';
import {Pencil} from '../../lib/icons';
import type {FlowCanvasEdge, FlowCanvasNode} from '../../../frontend/utils/flow';
import {ref, onBeforeUnmount, computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function FlowCanvas(
	props: {
		nodes: FlowCanvasNode[];
		edges: FlowCanvasEdge[];
		/** The block whose settings are open. */
		selected?: string | null;
		editLabel?: string;
		selectable?: boolean;
	} & ComponentProps
) {
	const emit = useEmit(props);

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
		})
	);

	return (
		<View
			class='shrink min-w-auto block h-full w-full bg-background'
			ref={(el: any) => {
				root.value = dom(el);
			}}
			testID='flow-canvas'
		>
			<VueFlow
				nodes={flowNodes.value}
				edges={flowEdges.value}
				nodesDraggable={false}
				nodesConnectable={false}
				minZoom={0.4}
				maxZoom={1.5}
				onPaneReady={ready}
				nodeBlockSlot={(slot: any) => (
					<View class='block relative' testID={`flow-node-${slot.id}`}>
						<Handle class='!opacity-0' type='target' position={Position.Top} />
						<If when={slot.data.editable}>
							<HtmlButton
								class={cx(
									'absolute -left-3 -top-3 z-10 flex h-7 w-7 items-center justify-center rounded-full border bg-card text-muted-foreground shadow-sm transition-colors hover:border-primary hover:text-primary',
									props.selected === slot.id ? 'border-primary text-primary' : 'border-border'
								)}
								type='button'
								accessibilityLabel={props.editLabel}
								accessibilityHint={props.editLabel}
								testID={`flow-edit-${slot.id}`}
								onClick={() => {
									emit('edit', slot.id);
								}}
							>
								<Pencil class='h-3.5 w-3.5' />
							</HtmlButton>
						</If>
						<If when={slot.data.badge}>
							<Text
								class={cx('border-border absolute -top-3 rounded-full border bg-card px-2 py-0.5 text-[10px] font-medium z-[1]', [
									slot.data.editable ? 'left-6' : 'left-3',
									slot.data.tone === 'accent'
										? 'border-primary/50 text-primary'
										: slot.data.tone === 'danger'
											? 'border-destructive/50 text-destructive'
											: 'border-border text-muted-foreground',
								])}
							>
								{slot.data.badge}
							</Text>
						</If>
						<Dynamic
							class={cx('border-border w-60 rounded-lg border bg-card px-4 pb-3 pt-4 text-left shadow-sm transition-colors', [
								props.selected === slot.id
									? 'border-primary ring-2 ring-primary/30'
									: slot.data.tone === 'accent'
										? 'border-primary/50'
										: 'border-border',
								slot.data.lit ? 'ring-2 ring-primary' : '',
								slot.data.editable || props.selectable
									? 'cursor-pointer hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
									: '',
							])}
							is={slot.data.editable || props.selectable ? 'button' : 'div'}
							type={slot.data.editable || props.selectable ? 'button' : undefined}
							onClick={() => {
								slot.data.editable ? emit('edit', slot.id) : props.selectable ? emit('select', slot.id) : undefined;
							}}
						>
							<Text class={cx('truncate text-sm font-medium', slot.data.missing ? 'text-destructive' : 'text-foreground')} web={{element: 'p'}}>
								{slot.data.title}
							</Text>
							<If
								when={slot.data.warning}
								else={
									<If when={slot.data.subtitle}>
										<Text class='truncate text-xs text-muted-foreground' web={{element: 'p'}}>
											{slot.data.subtitle}
										</Text>
									</If>
								}
							>
								<Text class='truncate text-xs text-destructive' web={{element: 'p'}}>
									{slot.data.warning}
								</Text>
							</If>
							<If when={slot.data.note}>
								<Text class='mt-1.5 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground' web={{element: 'p'}}>
									{slot.data.note}
								</Text>
							</If>
						</Dynamic>
						<Handle class='!opacity-0' type='source' position={Position.Bottom} />
					</View>
				)}
			>
				<Background patternColor='var(--border)' gap={18} size={1.5} />
			</VueFlow>
		</View>
	);
}
