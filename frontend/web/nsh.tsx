// The module `nsh` for the web build: the same components and functions, drawn as plain elements.
import {insert, Portal, render} from 'solid-js/web';
import type {JSX} from 'solid-js';
import {twMerge} from 'tailwind-merge';
import {dragSource, dropZone} from './drag';
import {elementFor, host, bindStyle} from './host';
import {bind, signal, untracked} from './reactivity';

export {batch, cleanup, computed, context, effect, signal, untracked} from './reactivity';
export type {JSX, Accessor} from 'solid-js';
export type Signal<T> = ReturnType<typeof signal<T>>;

type Props = Record<string, any>;

export function View(props: Props): JSX.Element {
	const element = host(elementFor(props, 'div'), props, 'view');
	if ('dragValue' in props) dragSource(element, props);
	if ('canDrop' in props) dropZone(element, props);
	insert(element, () => props.children);
	return element;
}

export function Text(props: Props): JSX.Element {
	const element = host(elementFor(props, 'span'), props, 'text');
	insert(element, () => props.children);
	return element;
}

export function Scroll(props: Props): JSX.Element {
	const outer = host(elementFor(props, 'div'), props, untracked(() => props.horizontal) ? 'view scroll-x' : 'view scroll-y');
	const inner = document.createElement('div');
	bind(
		() => `view ${props.contentClass ?? ''}`,
		classes => (inner.className = classes)
	);
	if ('contentStyle' in props) bindStyle(inner, () => props.contentStyle);
	if ('onScroll' in props) {
		outer.addEventListener('scroll', () =>
			props.onScroll?.({
				offset: {x: outer.scrollLeft, y: outer.scrollTop},
				contentSize: {width: outer.scrollWidth, height: outer.scrollHeight},
				size: {width: outer.clientWidth, height: outer.clientHeight},
			})
		);
	}
	outer.append(inner);
	insert(inner, () => props.children);
	return outer;
}

/** A picture, or with `tint-current` its shape in the color of the text around it. */
export function Image(props: Props): JSX.Element {
	const source = () => (typeof props.src === 'string' ? props.src : props.src?.url);
	if (untracked(() => /tint-current/.test(props.class ?? ''))) {
		const icon = host(
			document.createElement('span'),
			new Proxy(props, {get: (target, name) => (name === 'class' ? twMerge(target.class) : target[name as string])}),
			'icon'
		);
		bind(source, url => icon.style.setProperty('mask-image', `url("${url}")`));
		return icon;
	}
	const image = host(document.createElement('img'), props);
	bind(
		() => props.accessibilityLabel ?? '',
		label => (image.alt = label)
	);
	image.addEventListener('load', () => props.onLoad?.({size: {width: image.naturalWidth, height: image.naturalHeight}}));
	image.addEventListener('error', () => props.onError?.({}));
	bind(source, url => (url ? (image.src = url) : image.removeAttribute('src')));
	return image;
}

export function WebView(props: Props): JSX.Element {
	const frame = host(document.createElement('iframe'), props);
	frame.setAttribute('sandbox', 'allow-scripts');
	bind(
		() => props.html,
		html => html !== undefined && (frame.srcdoc = html)
	);
	bind(
		() => props.src,
		src => src && (frame.src = src)
	);
	return frame;
}

/** Lies above the page and lets presses through beside its content. */
export function Overlay(props: Props): JSX.Element {
	const layer = document.createElement('div');
	layer.popover = 'manual';
	host(layer, props, 'view popup overlay');
	insert(layer, () => props.children);
	queueMicrotask(() => layer.isConnected && layer.showPopover());
	return <Portal>{layer}</Portal>;
}

export const mount = (app: () => JSX.Element) => void render(app, document.getElementById('app')!);

const size = signal({width: innerWidth, height: innerHeight});
addEventListener('resize', () => size.set({width: innerWidth, height: innerHeight}));
export const windowSize = () => size();

const dark = matchMedia('(prefers-color-scheme: dark)');
const system = signal<'dark' | 'light'>(dark.matches ? 'dark' : 'light');
dark.addEventListener('change', () => system.set(dark.matches ? 'dark' : 'light'));
export const colorScheme = () => system();

// The page's own classes and variables carry the theme.
export const setColorScheme = () => {};
export const setTheme = () => {};
export const token = (name: string) => getComputedStyle(document.body).getPropertyValue(`--${name}`).trim() || null;

// The browser keeps the page clear of notches and the keyboard.
export const safeArea = () => ({top: 0, bottom: 0, left: 0, right: 0});
export const keyboardFrame = () => ({height: 0});
export const Keyboard = {
	dismiss() {
		const field = document.activeElement;
		if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.blur();
	},
};

export const platform = {os: 'web', name: 'web', desktop: true};
export const locale = () => navigator.language;
export const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const Clipboard = {writeText: (value: string) => navigator.clipboard.writeText(value)};

export const UrlScheme = {
	url: () => location.href,
	setUrl: (url: string, options: {history?: string} = {}) => history[options.history === 'push' ? 'pushState' : 'replaceState']({}, '', url),
	on: (name: string, handler: (event: {url: string}) => void) => {
		if (name === 'change') addEventListener('popstate', () => handler({url: location.href}));
	},
};

/** The stylesheet plays the `chonk-*` classes, so a motion only says when it is over. */
export const createMotion = () => ({play: ({duration}: {duration: number}) => new Promise<void>(done => setTimeout(done, duration)), stop: () => {}});

// Only native apps use these.
const shell = {};
export {shell as host};
export const lifecycle = () => document.hidden ? 'background' : 'active';
export const Storage = localStorage;
export function nativeModule<T>(_: string): T {
	throw new Error('Only in the native apps');
}
export const Picker = {};
export const keymap = () => () => {};
export const openUrl = (url: string) => void open(url);
export const OffscreenCanvas = globalThis.OffscreenCanvas;
export const Path2D = globalThis.Path2D;
