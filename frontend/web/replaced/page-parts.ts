// Replaces `lib/page-parts.ts`.
import {host} from '../host';
import {bind} from '../reactivity';

export const realPage = true;

const OWN = /^(data-|aria-)|^(id|tabindex|type|name|min|max|step|rows|spellcheck|inputmode|for|colspan|scope)$/;

/** The attributes a page's own scripts, styles and tests look for. */
export const attributes = (props: any): any => ({
	attributes: () => ({...props.attributes?.(), ...Object.fromEntries(Object.keys(props).flatMap(name => (OWN.test(name) ? [[name, props[name]]] : [])))}),
});

export function fileInput(props: any): any {
	const input = document.createElement('input');
	input.type = 'file';
	bind(
		() => props.accept ?? '',
		value => {
			input.accept = value;
		}
	);
	input.multiple = props.multiple !== undefined && props.multiple !== false;
	input.addEventListener('change', event => {
		props.onInput?.(event);
		props.onChange?.(event);
	});
	return host(input, new Proxy({...attributes(props)}, {get: (target, name) => (name === 'ref' ? undefined : (target[name] ?? props[name])), has: () => false}));
}

export const messageListRole = 'log';
