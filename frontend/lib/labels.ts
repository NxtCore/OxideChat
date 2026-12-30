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
