import {render} from 'solid-js/web';
import {place} from './place';
import {bind, cleanup, untracked} from './reactivity';

const TOOLTIP = Symbol('tooltip');

/** Says what a tooltip shows. `followTooltip` draws it while the pointer or the focus is on its element. */
export const Tooltip = (props: any): any => ({[TOOLTIP]: props});

function show(anchor: HTMLElement, props: any): () => void {
	const bubble = document.createElement('div');
	bubble.popover = 'manual';
	bubble.className = `view popup pointer-events-none ${props.class ?? ''}`;
	bubble.dataset.slot = 'tooltip-content';
	bubble.setAttribute('role', 'tooltip');
	const dispose = render(() => props.children, bubble);
	(anchor.closest('dialog') ?? document.body).append(bubble);
	bubble.showPopover();
	const stop = place(anchor, bubble, props);
	return () => {
		stop();
		dispose();
		bubble.remove();
	};
}

export function followTooltip(element: HTMLElement, read: () => any) {
	let content: any;
	let hide: (() => void) | undefined;
	const close = () => {
		hide?.();
		hide = undefined;
	};
	const open = () => {
		const props = content?.[TOOLTIP];
		if (props && !hide && !untracked(() => props.disabled)) hide = untracked(() => show(element, props));
	};
	bind(read, next => {
		content = next;
		if (next?.[TOOLTIP]) element.removeAttribute('title');
		else if (next) element.title = String(next);
		else element.removeAttribute('title');
	});
	element.addEventListener('pointerenter', event => event.pointerType !== 'touch' && open());
	element.addEventListener('focusin', () => element.matches(':focus-visible') && open());
	for (const type of ['pointerleave', 'focusout', 'click']) element.addEventListener(type, close);
	element.addEventListener('keydown', event => event.key === 'Escape' && close());
	cleanup(close);
}
