import {autoUpdate, computePosition, flip, offset, shift, size} from '@floating-ui/dom';
import type {Placement} from '@floating-ui/dom';

const EDGE = 4;

/** Keeps a popup beside its anchor, and tells `onPosition` how much height is free there. */
export function place(anchor: Element, popup: HTMLElement, props: any): () => void {
	const align = props.align && props.align !== 'center' ? `-${props.align}` : '';
	return autoUpdate(anchor, popup, async () => {
		const {x, y} = await computePosition(anchor, popup, {
			strategy: 'fixed',
			placement: `${props.placement ?? 'bottom'}${align}` as Placement,
			middleware: [
				offset(props.offset ?? 0),
				flip(),
				shift({padding: props.margin ?? 0}),
				size({
					padding: EDGE,
					apply: ({availableHeight}) => {
						const height = Math.floor(availableHeight);
						popup.style.setProperty('--popup-room', `${height}px`);
						props.onPosition?.({available: {height}});
					},
				}),
			],
		});
		Object.assign(popup.style, {left: `${x}px`, top: `${y}px`});
	});
}
