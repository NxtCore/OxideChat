// The accessible name an HTML <label> gives its control.
// shortcut: reads the drawn text once, so a label whose text changes later keeps its first name; use a text prop when labels must follow.
import {signal} from 'nsh';
import {requestAnimationFrame} from './browser';
import {elementOf} from './dom';

const names = signal<Record<string, string>>({});

export const labelText = (id: string | undefined): string | undefined => (id ? names()[id] : undefined);

export function readLabel(node: any, use: (text: string) => void, tries = 10) {
	requestAnimationFrame(() => {
		const text = elementOf(node)?.textContent?.trim();
		if (text) use(text);
		else if (tries) readLabel(node, use, tries - 1);
	});
}

export function nameControl(id: string | undefined, node: any) {
	if (id && node) readLabel(node, text => names.update(all => ({...all, [id]: text})));
}
