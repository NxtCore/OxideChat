import {cleanup, effect, signal, untracked} from 'nsh';
import type {JSX} from 'nsh';

const targets = new Map<string, ReturnType<typeof signal<any>>>();
const target = (name: string) => {
	if (!targets.has(name)) targets.set(name, signal<any>(null));
	return targets.get(name)!;
};

/** Shows its children in the `TeleportTarget` of the same name. */
export function Teleport(props: {to: string; children?: any}): JSX.Element {
	const slot = target(props.to);
	const draw = () => props.children;
	effect(() => untracked(() => slot.set(() => draw)));
	cleanup(() => {
		if (untracked(slot) === draw) slot.set(null);
	});
	return null;
}

/** What is teleported to `name`, or null. */
export const teleported = (name: string) => target(name)();
