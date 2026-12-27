import {cleanup, computed, effect, signal, untracked} from 'nsh';
import type {JSX} from 'nsh';
import {realPage} from './page-parts';

const targets = new Map<string, ReturnType<typeof signal<any>>>();
const target = (name: string) => {
	if (!targets.has(name)) targets.set(name, signal<any>(null));
	return targets.get(name)!;
};

/** Shows its children where `teleported(to)` is drawn, or in place while `disabled`. */
export function Teleport(props: {to: string; disabled?: boolean; children?: any}): JSX.Element {
	const slot = target(props.to);
	// The page keeps its elements when they move, as Vue's Teleport does.
	const kept = computed(() => props.children);
	const draw = () => (realPage ? kept() : props.children);
	effect(() => {
		const away = !props.disabled;
		untracked(() => (away ? slot.set(draw) : slot() === draw && slot.set(null)));
	});
	cleanup(() => {
		if (untracked(slot) === draw) slot.set(null);
	});
	return <If when={props.disabled}>{draw()}</If>;
}

/** What is teleported to `name`, or null. */
export const teleported = (name: string) => target(name)();
