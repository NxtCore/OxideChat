// Replaces `ui/markup.tsx`: the browser draws the HTML, with the web app's own `prose` styles.
import type {JSX} from 'solid-js';
import {host} from '../host';
import {bind} from '../reactivity';
import {attributes} from './page-parts';

export function Markup(props: any): JSX.Element {
	const {html: _, onClick, ...rest} = Object.getOwnPropertyDescriptors(props);
	const element = host(document.createElement('div'), Object.defineProperties(attributes(props), rest));
	bind(
		() => props.html ?? '',
		html => (element.innerHTML = html)
	);
	if (onClick) element.addEventListener('click', event => props.onClick?.(event));
	return element;
}
