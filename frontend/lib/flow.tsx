// The part of @vue-flow/core that FlowCanvas uses: placed nodes, smoothstep edges, labels, pan and fit.
import {effect, Image, signal, Text, untracked, View} from 'nsh';
import type {JSX} from 'nsh';
import {paint, Svg} from '../ui/html';
import {svgUrl} from './icon';
import {useThemeStore} from '../stores/theme';

export const Position = {Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right'} as const;
export interface Node {
	id: string;
	type?: string;
	position: {x: number; y: number};
	data?: any;
}
export interface Edge {
	id: string;
	source: string;
	target: string;
	label?: string;
	animated?: boolean;
	style?: any;
	labelStyle?: any;
	labelBgStyle?: any;
	[key: string]: any;
}
export interface VueFlowStore {
	fitView: (options?: {maxZoom?: number; padding?: number}) => void;
}

export const Handle = (_props: any): JSX.Element => null;

/** The dots behind the flow, which VueFlow draws from this element's props. */
export const Background = (_props: any): JSX.Element => null;

/** CSS variables mean nothing inside a picture, so the theme's own values take their place. */
const resolved = (value: string) => value.replace(/var\(--([\w-]+)\)/g, (all, name) => paint(name) ?? all);

const STUB = 20;
const RADIUS = 5;

/** VueFlow's smoothstep path from a block's bottom to another's top: two bends at half height. */
export function smoothStep(sx: number, sy: number, tx: number, ty: number): {path: string; x: number; y: number} {
	const corner = (points: [number, number][]) =>
		points
			.map(([x, y], index) => {
				if (index === 0) return `M${x} ${y}`;
				const next = points[index + 1];
				if (!next) return `L${x} ${y}`;
				const last = points[index - 1];
				const size = Math.min(Math.hypot(x - last[0], y - last[1]) / 2, Math.hypot(next[0] - x, next[1] - y) / 2, RADIUS);
				if (!size) return `L${x} ${y}`;
				const toward = ([a, b]: [number, number]) => [x + Math.sign(a - x) * size, y + Math.sign(b - y) * size];
				return `L${toward(last).join(' ')}Q${x} ${y} ${toward(next).join(' ')}`;
			})
			.join('');
	const middle = (sy + ty) / 2;
	if (ty - sy >= STUB * 2)
		return {
			path: corner([
				[sx, sy],
				[sx, middle],
				[tx, middle],
				[tx, ty],
			]),
			x: (sx + tx) / 2,
			y: middle,
		};
	const side = (sx + tx) / 2;
	return {
		path: corner([
			[sx, sy],
			[sx, sy + STUB],
			[side, sy + STUB],
			[side, ty - STUB],
			[tx, ty - STUB],
			[tx, ty],
		]),
		x: side,
		y: middle,
	};
}

export function VueFlow(props: any): JSX.Element {
	const sizes = signal<Record<string, {width: number; height: number}>>({});
	const canvas = signal({width: 0, height: 0});
	const view = signal({x: 0, y: 0, zoom: 1});
	const size = (id: string) => sizes()[id] ?? {width: 240, height: 60};
	const box = () => {
		const nodes: Node[] = props.nodes ?? [];
		const left = Math.min(...nodes.map(node => node.position.x));
		const top = Math.min(...nodes.map(node => node.position.y));
		return {
			left,
			top,
			width: Math.max(...nodes.map(node => node.position.x + size(node.id).width)) - left,
			height: Math.max(...nodes.map(node => node.position.y + size(node.id).height)) - top,
		};
	};
	const fitView = ({maxZoom = props.maxZoom ?? 2, padding = 0.1} = {}) => {
		const {width, height} = canvas();
		if (!width || !props.nodes?.length) return;
		const all = box();
		const zoom = Math.max(props.minZoom ?? 0.5, Math.min(maxZoom, width / (all.width * (1 + padding)), height / (all.height * (1 + padding))));
		view.set({zoom, x: width / 2 - (all.left + all.width / 2) * zoom, y: height / 2 - (all.top + all.height / 2) * zoom});
	};
	effect(() => {
		if (!props.nodes?.every((node: Node) => sizes()[node.id])) return;
		canvas();
		untracked(() => fitView({maxZoom: 1, padding: 0.15}));
	});
	const theme = useThemeStore();
	const lines = () => {
		void theme.currentMode;
		const all = box();
		const pad = 60;
		const place = (id: string) => (props.nodes as Node[]).find(node => node.id === id);
		const edges = (props.edges as Edge[]).flatMap(edge => {
			const [from, to] = [place(edge.source), place(edge.target)];
			if (!from || !to) return [];
			return [
				{
					edge,
					...smoothStep(
						from.position.x + size(from.id).width / 2,
						from.position.y + size(from.id).height,
						to.position.x + size(to.id).width / 2,
						to.position.y
					),
				},
			];
		});
		const [left, top, width, height] = [all.left - pad, all.top - pad, all.width + pad * 2, all.height + pad * 2];
		const markup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}" fill="none">${edges.map(({edge, path}) => `<path d="${path}" stroke="${resolved(edge.style?.stroke ?? '')}" stroke-width="${edge.style?.strokeWidth ?? 1}" ${edge.animated ? 'stroke-dasharray="5"' : edge.style?.strokeDasharray ? `stroke-dasharray="${edge.style.strokeDasharray}"` : ''}/>`).join('')}</svg>`;
		return {left, top, width, height, edges, url: svgUrl(markup)};
	};
	const dots = () => {
		const gap = 18 * view().zoom;
		const [dx, dy] = [((view().x % gap) + gap) % gap, ((view().y % gap) + gap) % gap];
		void theme.currentMode;
		return `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas().width}" height="${canvas().height}"><pattern id="p" x="${dx}" y="${dy}" width="${gap}" height="${gap}" patternUnits="userSpaceOnUse"><circle cx="${0.75 * view().zoom}" cy="${0.75 * view().zoom}" r="${0.75 * view().zoom}" fill="${resolved('var(--border)')}"/></pattern><rect width="100%" height="100%" fill="url(#p)"/></svg>`;
	};
	let last: {x: number; y: number} | null = null;
	const pan = (event: any) => {
		const {x, y} = event.pagePosition;
		if (event.pressedButton && last) view.set({...view(), x: view().x + x - last.x, y: view().y + y - last.y});
		last = event.pressedButton ? {x, y} : null;
	};
	const wheel = (event: any) => {
		const {x, y, zoom} = view();
		const next = Math.max(props.minZoom ?? 0.5, Math.min(props.maxZoom ?? 2, zoom * Math.pow(2, -(event.delta?.y ?? event.deltaY ?? 0) * 0.002)));
		view.set({zoom: next, x: event.position.x - ((event.position.x - x) / zoom) * next, y: event.position.y - ((event.position.y - y) / zoom) * next});
	};
	return (
		<View
			class='size-full overflow-hidden relative select-none'
			onLayout={event => canvas.set(event.bounds.size)}
			onMouseMove={pan}
			onMouseLeave={() => (last = null)}
			onWheel={wheel}
		>
			<If when={canvas().width}>
				<Svg class='absolute left-0 top-0 size-full' markup={dots()} />
			</If>
			<View class='absolute left-0 top-0' style={{transform: [{translateX: view().x}, {translateY: view().y}, {scale: view().zoom}], transformOrigin: 'top left'}}>
				<If when={props.nodes?.length}>
					<Image
						class='absolute'
						src={lines().url}
						style={{left: lines().left, top: lines().top, width: lines().width, height: lines().height, maxWidth: lines().width}}
					/>
				</If>
				<Each of={props.nodes ?? []} key={(node: Node) => node.id}>
					{(node: any) => (
						<View
							class='absolute'
							style={{left: node().position.x, top: node().position.y}}
							onLayout={event => sizes.update(all => ({...all, [untracked(node).id]: event.bounds.size}))}
						>
							{props.nodeBlockSlot?.({
								get id() {
									return node().id;
								},
								get data() {
									return node().data;
								},
							})}
						</View>
					)}
				</Each>
				<Each of={lines().edges.filter(item => item.edge.label)} key={item => item.edge.id}>
					{(item: any) => (
						<View class='absolute w-0 h-0 items-center justify-center' style={{left: item().x, top: item().y}}>
							<Text
								class={`absolute whitespace-nowrap rounded-[4px] border bg-card px-1.5 py-[3px] font-mono text-[10px] leading-none ${/destructive/.test(item().edge.labelStyle?.fill) ? 'border-destructive text-destructive' : 'border-border text-muted-foreground'}`}
							>
								{item().edge.label}
							</Text>
						</View>
					)}
				</Each>
			</View>
			{props.children}
		</View>
	);
}
