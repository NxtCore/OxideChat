import {bind, cleanup, untracked} from './reactivity';
import {followTooltip} from './tooltip';

/** The element that took a press, so that the ones around it leave it alone, as in NSH. */
export const pressedBy = new WeakMap<Event, Element>();

const UNITLESS = /^(opacity|flex|flex-grow|flex-shrink|z-index|font-weight|line-height|scale|aspect-ratio|order|grid-row|grid-column)$/;
const kebab = (name: string) => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);

function toCss(style: any): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [name, value] of Object.entries(Object.assign({}, ...[style].flat(Infinity).filter(Boolean)))) {
		if (value === null || value === undefined) continue;
		const property = kebab(name);
		if (property === 'transform' && Array.isArray(value))
			out[property] = value
				.flatMap(part => Object.entries(part).map(([move, by]) => `${move}(${typeof by === 'number' && move.startsWith('translate') ? `${by}px` : by})`))
				.join(' ');
		else if (Array.isArray(value)) out[property] = value.map(part => `${part}px`).join(' ');
		else out[property] = typeof value === 'number' && !UNITLESS.test(property) ? `${value}px` : String(value);
	}
	return out;
}

export function bindStyle(element: HTMLElement, read: () => any) {
	bind(
		() => toCss(read()),
		(next, previous) => {
			for (const name in previous) if (!(name in next)) element.style.removeProperty(name);
			for (const name in next) if (next[name] !== previous?.[name]) element.style.setProperty(name, next[name]);
		}
	);
}

const text = (value: any) => (value === undefined || value === null ? undefined : String(value));
const state = (value: any, on: string, off: string) => (value === undefined || value === null ? undefined : value === 'mixed' ? 'indeterminate' : value ? on : off);

function attributesOf(props: any, element: HTMLElement): Record<string, string | undefined> {
	const {expanded, selected, checked, pressed, current, invalid, disabled, busy} = props.accessibilityState ?? {};
	const value = props.accessibilityValue;
	const heading = /^H\d$/.test(element.tagName);
	const out: Record<string, string | undefined> = {
		id: text(props.nativeID),
		role: heading ? undefined : props.role === 'header' ? 'heading' : props.role,
		tabindex: props.focusable ? '0' : undefined,
		'data-testid': props.testID,
		'aria-label': props.accessibilityLabel,
		title: text(props.accessibilityHint),
		'aria-hidden': props.accessibilityElementsHidden ? 'true' : undefined,
		'aria-live': props.accessibilityLiveRegion,
		'aria-expanded': text(expanded),
		'aria-selected': text(selected),
		'aria-checked': text(checked),
		'aria-pressed': text(pressed),
		'aria-current': current ? 'page' : undefined,
		'aria-invalid': invalid ? 'true' : undefined,
		'aria-busy': busy ? 'true' : undefined,
		'aria-valuemin': text(value?.min),
		'aria-valuemax': text(value?.max),
		'aria-valuenow': text(value?.now),
		'aria-valuetext': value?.text,
		'data-state': state(expanded, 'open', 'closed') ?? state(checked, 'checked', 'unchecked') ?? state(selected, 'active', 'inactive'),
	};
	if (props.disabled || disabled) out[props.disabled && 'disabled' in element ? 'disabled' : 'aria-disabled'] = props.disabled && 'disabled' in element ? '' : 'true';
	if (props.attributes) for (const [name, own] of Object.entries(props.attributes())) if (own !== undefined) out[name] = own === null ? undefined : String(own);
	return out;
}

function bindAttributes(element: HTMLElement, props: any) {
	bind(
		() => attributesOf(props, element),
		(next, previous) => {
			for (const name of new Set([...Object.keys(previous ?? {}), ...Object.keys(next)])) {
				if (next[name] === previous?.[name]) continue;
				if (next[name] === undefined) element.removeAttribute(name);
				else element.setAttribute(name, next[name]!);
			}
		}
	);
}

/** A DOM event as NSH reports one. */
export const nshEvent = (event: any) => ({
	key: event.key,
	modifiers: {control: event.ctrlKey, shift: event.shiftKey, alt: event.altKey, platform: event.metaKey},
	isComposing: event.isComposing,
	get position() {
		const {left, top} = event.currentTarget.getBoundingClientRect();
		return {x: event.clientX - left, y: event.clientY - top};
	},
	pressedButton: event.buttons ? 'left' : null,
	pagePosition: {x: event.clientX, y: event.clientY},
	clickCount: event.detail,
	pointerId: event.pointerId,
	pointerType: event.pointerType,
	button: ['left', 'middle', 'right'][event.button],
});

const pasted = (event: any) => ({
	files: [...event.clipboardData.files],
	text: event.clipboardData.getData('text'),
	preventDefault: () => event.preventDefault(),
});

const EVENTS: Record<string, string> = {
	onMouseEnter: 'mouseenter',
	onMouseLeave: 'mouseleave',
	onMouseMove: 'mousemove',
	onPointerMove: 'pointermove',
	onKeyDown: 'keydown',
	onKeyUp: 'keyup',
	onFocusIn: 'focusin',
	onFocusOut: 'focusout',
	onPressDown: 'pointerdown',
	onPressUp: 'pointerup',
	onContextMenu: 'contextmenu',
};
const DRAGS: Record<string, string> = {onFileDragEnter: 'dragenter', onFileDragLeave: 'dragleave', onFileDrop: 'drop'};

function listen(element: HTMLElement, props: any) {
	for (const [name, type] of Object.entries(EVENTS)) {
		if (!props[name]) continue;
		element.addEventListener(type, event => {
			if (type === 'contextmenu' && props[name]) event.preventDefault();
			props[name]?.(nshEvent(event));
		});
	}
	if (props.onPaste) element.addEventListener('paste', event => props.onPaste?.(pasted(event)));
	if (props.onWheel) {
		element.addEventListener('wheel', event => {
			event.preventDefault();
			props.onWheel?.(Object.assign(nshEvent(event), {delta: {x: event.deltaX, y: event.deltaY}}));
		});
	}
	if (props.onFileDrop) {
		element.addEventListener('dragover', event => event.preventDefault());
		for (const [name, type] of Object.entries(DRAGS)) {
			element.addEventListener(type, (event: any) => {
				event.preventDefault();
				props[name]?.({files: [...(event.dataTransfer?.files ?? [])]});
			});
		}
	}
	if (props.onLayout) {
		const observer = new ResizeObserver(() => {
			const {x, y} = element.getBoundingClientRect();
			props.onLayout?.({bounds: {origin: {x, y}, size: {width: element.offsetWidth, height: element.offsetHeight}}});
		});
		observer.observe(element);
		cleanup(() => observer.disconnect());
	}
}

function listenForPress(element: HTMLElement, props: any) {
	element.addEventListener('click', event => {
		if (!props.onPress || props.disabled || pressedBy.has(event)) return;
		pressedBy.set(event, element);
		props.onPress(nshEvent(event));
	});
	if (element.tagName === 'BUTTON') return;
	element.addEventListener('keydown', event => {
		if (event.target !== element || !props.focusable || (event.key !== 'Enter' && event.key !== ' ')) return;
		event.preventDefault();
		element.click();
	});
}

export function host<T extends HTMLElement>(element: T, props: any, base = ''): T {
	bind(
		() => `${base} ${props.class ?? ''}${Object.entries(props.classList ?? {}).reduce((all, [name, on]) => (on ? `${all} ${name}` : all), '')}`.trim(),
		classes => (element.className = classes)
	);
	if ('style' in props) bindStyle(element, () => props.style);
	bindAttributes(element, props);
	if ('tooltip' in props) followTooltip(element, () => props.tooltip);
	if ('onPress' in props) listenForPress(element, props);
	untracked(() => {
		listen(element, props);
		props.ref?.(element);
	});
	return element;
}

const BUTTONS = new Set(['button', 'tab', 'combobox', 'switch', 'checkbox', 'radio', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option']);

/** The element a view is drawn as: what the page asked for, else what its role means. */
export function elementFor(props: any, fallback: string): HTMLElement {
	const {web, role, accessibilityLevel} = untracked(() => ({web: props.web, role: props.role, accessibilityLevel: props.accessibilityLevel}));
	const element = document.createElement(web?.element ?? (BUTTONS.has(role) ? 'button' : role === 'header' ? `h${accessibilityLevel ?? 2}` : fallback));
	if (element instanceof HTMLButtonElement) element.type = 'button';
	if (element.localName === 'main') Object.assign(element, {id: 'main-content', tabIndex: -1});
	return element;
}
