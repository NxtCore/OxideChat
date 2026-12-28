// The module `nsh/base` for the web build: the browser's own controls behind NSH's props.
import {insert} from 'solid-js/web';
import {Show} from 'solid-js';
import type {JSX} from 'solid-js';
import {host} from './host';
import {View} from './nsh';
import {bind, untracked} from './reactivity';

export {Tooltip} from './tooltip';
export {Dialog, Menu, MenuItem, MenuSeparator, Popover, Sheet, Submenu} from './popups';

type Props = Record<string, any>;

/** Grows a textarea with its text where the browser has no `field-sizing`. */
const grow = (field: HTMLElement) => {
	if (field.tagName !== 'TEXTAREA' || CSS.supports('field-sizing', 'content')) return;
	field.style.height = 'auto';
	field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
};

export function Input(props: Props): JSX.Element {
	const multiline = untracked(() => !!props.multiline);
	const field = document.createElement(multiline ? 'textarea' : 'input');
	const selectable = field as HTMLElement & {setSelection?: (start: number, end: number) => void};
	selectable.setSelection = (start, end) => (field.type === 'number' ? field.select() : field.setSelectionRange(start, end));
	host(field, props);
	bind(
		() => props.placeholder ?? '',
		placeholder => (field.placeholder = placeholder)
	);
	bind(
		() => !!props.readonly,
		readonly => (field.readOnly = readonly)
	);
	bind(
		() => props.maxLength,
		length => (length === undefined ? field.removeAttribute('maxlength') : (field.maxLength = length))
	);
	bind(
		() => props.autoComplete,
		complete => complete && field.setAttribute('autocomplete', complete)
	);
	if (props.autoCapitalize) field.setAttribute('autocapitalize', props.autoCapitalize);
	bind(
		() => String(props.value ?? ''),
		value => {
			// A half-typed number such as `1.` is the same number, and writing it back would take the point away.
			if (field.value === value || (field.type === 'number' && value !== '' && Number(field.value) === Number(value) && field === document.activeElement)) return;
			field.value = value;
			queueMicrotask(() => grow(field));
		}
	);
	field.addEventListener('input', () => {
		props.onChange?.({value: field.value});
		grow(field);
	});
	field.addEventListener('keydown', (event: any) => {
		if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || props.submitBehavior === 'newline') return;
		event.preventDefault();
		props.onSubmit?.();
	});
	field.addEventListener('focus', () => props.onFocus?.());
	field.addEventListener('blur', () => props.onBlur?.());
	field.addEventListener('select', () => props.onSelectionChange?.({start: field.selectionStart, end: field.selectionEnd}));
	field.addEventListener('paste', (event: any) => {
		const files = [...event.clipboardData.files];
		if (files.length) event.preventDefault();
		props.onPaste?.({files, text: event.clipboardData.getData('text')});
	});
	if (untracked(() => props.autoFocus)) setTimeout(() => field.focus());
	return field;
}

export function Link(props: Props): JSX.Element {
	const link = host(document.createElement('a'), props, 'view');
	bind(
		() => String(props.href ?? ''),
		href => (link.href = href)
	);
	bind(
		() => props.attributes?.()['aria-current'] ?? (props.current ? 'page' : undefined),
		current => (current ? link.setAttribute('aria-current', current) : link.removeAttribute('aria-current'))
	);
	link.addEventListener('click', event => {
		if (event.ctrlKey || event.metaKey || event.shiftKey) return;
		event.preventDefault();
		if (!props.disabled) props.onOpen?.();
	});
	insert(link, () => props.children);
	return link;
}

const toggle = (role: string) =>
	function Toggle(props: Props): JSX.Element {
		return (
			<View
				role={role}
				nativeID={props.nativeID}
				focusable={!props.disabled}
				disabled={props.disabled}
				testID={props.testID}
				accessibilityLabel={props.accessibilityLabel}
				accessibilityState={{checked: props.indeterminate ? 'mixed' : !!props.checked}}
				class={props.class}
				onPress={() => props.onChange?.({checked: !props.checked})}
			>
				<Show when={props.thumbClass} fallback={<Show when={props.checked || props.indeterminate}>{props.indicator}</Show>}>
					<span class={`view ${props.trackClass}`}>
						<span class={`view ${props.thumbClass}`} />
					</span>
				</Show>
			</View>
		);
	};
export const Switch = toggle('switch');
export const Checkbox = toggle('checkbox');

// shortcut: the browser's own look, draw track and thumb when a slider must match the Nuxt one to the pixel
export function Slider(props: Props): JSX.Element {
	const slider = document.createElement('input');
	slider.type = 'range';
	host(slider, new Proxy(props, {get: (target, name) => (name === 'class' ? `w-full accent-primary ${target.class ?? ''}` : target[name as string])}));
	bind(
		() => [props.min, props.max, props.step, props.value].join(),
		() => Object.assign(slider, {min: props.min, max: props.max, step: props.step, value: props.value})
	);
	slider.addEventListener('input', () => props.onChange?.({value: Number(slider.value)}));
	slider.addEventListener('change', () => props.onChangeEnd?.({value: Number(slider.value)}));
	return slider;
}

// shortcut: two date fields, build a month grid when a page needs to look like the Nuxt range calendar
export function Calendar(props: Props): JSX.Element {
	const day = (index: number) => (
		<input
			type='date'
			class='rounded-md border border-input bg-transparent px-2 py-1 text-sm'
			value={props.value?.[index] ?? ''}
			onChange={event => {
				const next = [props.value?.[0] ?? null, props.value?.[1] ?? null];
				next[index] = event.currentTarget.value || null;
				props.onChange?.({value: next});
			}}
		/>
	);
	return (
		<div class='view gap-2'>
			{day(0)}
			{day(1)}
		</div>
	);
}
