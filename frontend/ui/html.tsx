import {computed as memo, context, cleanup, effect, Image, Scroll, signal, Text, token, untracked, View, WebView} from 'nsh';
import type {Accessor, JSX, Signal} from 'nsh';
import {Checkbox, Input, Link} from 'nsh/base';
import {document, native, registerInput, window} from '../lib/browser';
import {imageBlob} from '../lib/image-cache';
import {imageSrcAllowed} from '../lib/image-src';
import {dismissMobileKeyboard, trackField} from '../lib/screen';
import {labelText, nameControl, readLabel} from '../lib/labels';
import {svgUrl, useIconClass} from '../lib/icon';
import {attributes, fileInput, realPage} from '../lib/page-parts';
import {css} from '../lib/vue';
import theme from '../theme.json';
import {cx, themed} from '../lib/utils';
import {DisabledContext, IconContext, PlainText, TriggerContext, useDisabled, useTrigger} from './trigger';

export const noop = () => {};

export function canRenderSandboxedHtml(): boolean {
	return realPage;
}

/** An event as the ported handlers read one. */
export function domEvent(source: any = {}, target: any = {}) {
	const modifiers = source.modifiers ?? {};
	return {
		key: KEY_NAMES[String(source.key).toLowerCase()] ?? source.key,
		ctrlKey: !!modifiers.control,
		shiftKey: !!modifiers.shift,
		altKey: !!modifiers.alt,
		metaKey: !!modifiers.platform,
		modifiers,
		isComposing: !!source.isComposing,
		clientX: source.pagePosition?.x ?? 0,
		clientY: source.pagePosition?.y ?? 0,
		offsetX: source.position?.x ?? 0,
		offsetY: source.position?.y ?? 0,
		button: source.button === 'right' ? 2 : source.button === 'middle' ? 1 : 0,
		detail: source.clickCount ?? 1,
		pointerId: source.pointerId,
		pointerType: source.pointerType,
		target,
		currentTarget: target,
		preventDefault: noop,
		stopPropagation: noop,
		stopImmediatePropagation: noop,
	};
}

const KEY_NAMES: Record<string, string> = {
	enter: 'Enter',
	return: 'Enter',
	escape: 'Escape',
	tab: 'Tab',
	backspace: 'Backspace',
	delete: 'Delete',
	up: 'ArrowUp',
	down: 'ArrowDown',
	left: 'ArrowLeft',
	right: 'ArrowRight',
	arrowup: 'ArrowUp',
	arrowdown: 'ArrowDown',
	arrowleft: 'ArrowLeft',
	arrowright: 'ArrowRight',
	space: ' ',
	home: 'Home',
	end: 'End',
};

const filesOf = (event: any) => {
	const files: File[] = (event.files ?? []).map((item: any) => item.file ?? item).filter(Boolean);
	return {
		files,
		types: ['Files'],
		items: files.map(file => ({kind: 'file', type: file.type, getAsFile: () => file})),
		getData: () => event.text ?? event.links?.[0] ?? '',
	};
};

export const pasteEvent = (event: any, target?: any) => ({...domEvent({}, target), clipboardData: filesOf(event), preventDefault: event.preventDefault ?? noop});

const touchPoint = (event: any) => ({clientX: event.pageX, clientY: event.pageY});

/** The handlers and accessibility props of an element, from their DOM names. */
export function hostProps(props: any): any {
	const trigger = useTrigger();
	const on = (name: string, extra: (event: any) => any = () => ({})) => {
		const handler = props[name];
		return handler ? (event: any) => handler({...domEvent(event), ...extra(event)}) : undefined;
	};
	return {
		...attributes(props),
		ref: (node: any) => {
			trigger?.ref?.(node);
			props.ref?.(node);
		},
		get tooltip() {
			return trigger?.tooltip?.() ?? props.tooltip;
		},
		get testID() {
			return props.testID;
		},
		get style() {
			return props.style;
		},
		get role() {
			return props.role;
		},
		get accessibilityLabel() {
			return props.accessibilityLabel;
		},
		get accessibilityHint() {
			return props.accessibilityHint;
		},
		get accessibilityState() {
			return props.accessibilityState;
		},
		get onMouseEnter() {
			return on('onMouseenter') ?? on('onMouseEnter') ?? on('onPointerenter');
		},
		get onMouseLeave() {
			return on('onMouseleave') ?? on('onMouseLeave') ?? on('onPointerleave');
		},
		get onMouseMove() {
			return on('onMousemove') ?? on('onMouseMove') ?? (realPage ? undefined : on('onPointermove'));
		},
		get onPointerMove() {
			return realPage ? on('onPointermove') : undefined;
		},
		get onPressDown() {
			const down = on('onPointerdown') ?? on('onMousedown');
			if (!down || !props.onPointerup || native) return down;
			return (event: any) => {
				const ends = ['pointerup', 'pointercancel'];
				const end = () => {
					ends.forEach(name => window.removeEventListener(name, end, true));
					props.onPointerup({});
				};
				ends.forEach(name => window.addEventListener(name, end, true));
				down(event);
			};
		},
		get onTouchMove() {
			return native ? on('onPointermove', touchPoint) : undefined;
		},
		get onTouchEnd() {
			return native ? on('onPointerup', touchPoint) : undefined;
		},
		get onTouchCancel() {
			return native ? (on('onPointercancel', touchPoint) ?? on('onPointerup', touchPoint)) : undefined;
		},
		get onContextMenu() {
			return on('onContextmenu') ?? on('onContextMenu');
		},
		get onFocusIn() {
			return on('onFocus') ?? on('onFocusin');
		},
		get onFocusOut() {
			return on('onBlur') ?? on('onFocusout');
		},
		get onKeyDown() {
			return on('onKeydown');
		},
		get onFileDragEnter() {
			return on('onDragenter') ?? on('onDragover');
		},
		get onFileDragLeave() {
			return on('onDragleave');
		},
		get onFileDrop() {
			return on('onDrop', event => ({dataTransfer: filesOf(event)}));
		},
		get onPaste() {
			return realPage && props.onPaste ? (event: any) => props.onPaste(pasteEvent(event)) : undefined;
		},
		get onLayout() {
			return props.onLayout;
		},
	};
}

/** Children of a control: a trigger around the control is not theirs. */
export function Inside(props: {children?: any; muted?: boolean; size?: string; plain?: boolean; onIcon?: () => void}): JSX.Element {
	if (props.plain) return <TriggerContext.Provider value={null}>{props.children}</TriggerContext.Provider>;
	return (
		<TriggerContext.Provider value={null}>
			<IconContext.Provider value={{seen: props.onIcon ?? noop, muted: props.muted, size: props.size}}>{props.children}</IconContext.Provider>
		</TriggerContext.Provider>
	);
}

interface Form {
	submit: () => void;
	disabledButtons: Set<() => boolean>;
	fieldChecks: Set<() => boolean>;
}
const FormContext = context<Form | null>(null);

export const OutsideForm = (props: {children?: any}): JSX.Element => <FormContext.Provider value={null}>{props.children}</FormContext.Provider>;

function register(checks: Set<() => boolean>, check: () => boolean) {
	checks.add(check);
	cleanup(() => checks.delete(check));
}

export function useForm(props: any): Form | null {
	const form = FormContext();
	if (form && untracked(() => props.type) === 'submit') register(form.disabledButtons, () => !!props.disabled);
	return form;
}

export function HtmlForm(props: any): JSX.Element {
	const disabledButtons = new Set<() => boolean>();
	const fieldChecks = new Set<() => boolean>();
	const submit = () => {
		if (disabledButtons.size && [...disabledButtons].every(disabled => disabled())) return;
		if (![...fieldChecks].every(valid => valid())) return;
		dismissMobileKeyboard();
		props.onSubmit?.({preventDefault: noop, stopPropagation: noop, target: {}});
	};
	return (
		<View
			{...hostProps(props)}
			class={cx('shrink min-w-auto border-border', /(^|\s)(flex|grid|block|hidden)(\s|$)/.test(cx(props.class)) ? '' : 'block', props.class)}
		>
			<FormContext.Provider value={{submit, disabledButtons, fieldChecks}}>{props.children}</FormContext.Provider>
		</View>
	);
}

/** Turns off every control inside while `disabled`; text stays readable and links keep working. */
export const DisabledArea = (props: {disabled: boolean; children?: any}): JSX.Element => {
	const area = DisabledContext();
	return <DisabledContext.Provider value={() => props.disabled || area()}>{props.children}</DisabledContext.Provider>;
};

export function HtmlDiv(props: any): JSX.Element {
	const trigger = useTrigger();
	return (
		<View
			{...hostProps(props)}
			class={cx('border-border', props.class, trigger?.class?.())}
			onPress={(props.onClick ?? props.onPress) ? event => (props.onClick ?? props.onPress)(domEvent(event)) : undefined}
		>
			<Inside plain>{props.children}</Inside>
		</View>
	);
}

export function HtmlButton(props: any): JSX.Element {
	const trigger = useTrigger();
	const disabled = useDisabled(props);
	const form = useForm(props);
	const press = (event: any) => {
		props.onClick?.(domEvent(event));
		trigger?.press?.();
		if (form && (props.type ?? 'submit') === 'submit') form.submit();
	};
	const layout = () => (/(^|\s)(flex|grid|block|inline-flex|hidden|absolute)(\s|$)/.test(cx(props.class)) ? '' : 'items-stretch justify-center');
	return (
		<View
			{...hostProps(props)}
			role={props.role ?? 'button'}
			focusable={!disabled()}
			disabled={disabled()}
			class={cx('shrink min-w-auto text-center border-border', layout(), props.class, trigger?.class?.())}
			onPress={press}
		>
			<Inside plain>{props.children}</Inside>
		</View>
	);
}

export function HtmlA(props: any): JSX.Element {
	const trigger = useTrigger();
	if (untracked(() => props.inline !== undefined)) {
		return (
			<Text
				role='link'
				class={cx(props.class)}
				style={props.style}
				testID={props.testID}
				accessibilityLabel={props.accessibilityLabel}
				onPress={() => {
					props.onClick?.(domEvent());
					window.open(props.href, props.target ?? '_self', 'noopener');
				}}
			>
				{props.children}
			</Text>
		);
	}
	return (
		<Link
			{...attributes(props)}
			href={props.href}
			class={cx('shrink min-w-auto border-border', props.class, trigger?.class?.())}
			style={props.style}
			testID={props.testID}
			accessibilityHint={props.accessibilityHint}
			accessibilityLabel={props.accessibilityLabel}
			tooltip={trigger?.tooltip?.() ?? props.tooltip}
			onOpen={() => {
				props.onClick?.(domEvent());
				window.open(props.href, props.target ?? '_self', 'noopener');
			}}
		>
			<Inside plain>{props.children}</Inside>
		</Link>
	);
}

interface Label {
	control?: {focus?: () => void; toggle?: () => void};
	name: Signal<string | undefined>;
}
const LabelContext = context<Label | null>(null);
/** A control's own name, else that of the label that points at it or is around it. */
export const controlName = (props: any, id: string | undefined, label: Label | null) => props.accessibilityLabel ?? labelText(id) ?? label?.name();
export const useLabel = () => LabelContext();

export function HtmlLabel(props: any): JSX.Element {
	const label: Label = {name: signal<string | undefined>(undefined)};
	const host = hostProps(props);
	const named = (node: any) => {
		host.ref(node);
		if (props.for) nameControl(props.for, node);
		else if (node) readLabel(node, text => label.name.set(text));
	};
	const press = () => {
		const control = props.for ? document.getElementById(props.for) : label.control;
		if (control?.toggle) control.toggle();
		else control?.focus?.();
	};
	if (realPage)
		return (
			<View {...hostProps(props)} class={cx('shrink min-w-auto border-border', props.class)} web={{element: 'label'}}>
				<LabelContext.Provider value={label}>{props.children}</LabelContext.Provider>
			</View>
		);
	return (
		<View
			{...host}
			ref={named}
			accessibilityElementsHidden={!!props.for}
			class={cx('shrink min-w-auto border-border', props.class)}
			onPress={press}
			focusable={false}
		>
			<LabelContext.Provider value={label}>{props.children}</LabelContext.Provider>
		</View>
	);
}

const KEYBOARDS: Record<string, any> = {email: 'email-address', number: 'numeric', url: 'url', tel: 'phone-pad'};

/** What an <input> and a <textarea> share: the value, the keys and the ref the handlers use. */
export function fieldProps(props: any, multiline: boolean, fieldId?: string) {
	const text = () => {
		const value = props.modelValue ?? props.value;
		return value === undefined || value === null ? '' : String(value);
	};
	const disabled = useDisabled(props);
	let node: any;
	let current = text();
	const target: any = {
		get value() {
			return current;
		},
		set value(value: string) {
			current = value;
			props.onUpdateModelValue?.(value);
		},
		get valueAsNumber() {
			return current === '' ? NaN : Number(current);
		},
		focus: () => node?.focus(),
		blur: () => node?.blur(),
		select: () => node?.setSelection(0, current.length),
		setSelectionRange: (start: number, end: number) => node?.setSelection(start, end),
		selectionStart: 0,
		selectionEnd: 0,
		style: {},
		get scrollHeight() {
			return 0;
		},
	};
	const label = LabelContext();
	if (label) label.control ??= target;
	const id = untracked(() => props.id);
	if (id) cleanup(registerInput(id, target));
	const focus = trackField(target);
	const handler = () => props.onKeydown;
	const form = FormContext();
	const valid = () => {
		if (node?.reportValidity) return node.reportValidity();
		if (props.required === undefined || props.required === false || disabled() || text()) return true;
		node?.focus();
		return false;
	};
	if (form) register(form.fieldChecks, valid);
	const takesEnter = () => !!handler() && (handler().takes ? handler().takes('Enter') : true);
	return {
		target,
		host: {
			...attributes(props),
			ref: (value: any) => {
				node = value;
				props.ref?.(target);
			},
			get value() {
				return (current = text());
			},
			get placeholder() {
				return props.placeholder;
			},
			get disabled() {
				return disabled();
			},
			get readonly() {
				return props.readonly !== undefined && props.readonly !== false;
			},
			get maxLength() {
				return props.maxlength ? Number(props.maxlength) : undefined;
			},
			get masked() {
				return props.type === 'password';
			},
			get keyboardType() {
				return KEYBOARDS[props.type] ?? 'default';
			},
			get autoComplete() {
				return props.autocomplete;
			},
			get autoCapitalize() {
				return 'none' as const;
			},
			get testID() {
				return props.testID;
			},
			get nativeID() {
				return props.id ?? fieldId;
			},
			get tooltip() {
				return props.tooltip;
			},
			get accessibilityLabel() {
				return controlName(props, id ?? fieldId, label);
			},
			get style() {
				return props.style;
			},
			get autoFocus() {
				return props.autofocus !== undefined && props.autofocus !== false;
			},
			multiline,
			get submitBehavior() {
				return multiline ? (takesEnter() ? ('submit' as const) : ('newline' as const)) : ('submit' as const);
			},
			onChange: ({value}: {value: string}) => {
				current = value;
				props.onUpdateModelValue?.(props.type === 'number' && value !== '' && !Number.isNaN(Number(value)) ? Number(value) : value);
				props.onInput?.({...domEvent({}, target)});
			},
			onSubmit: () => {
				handler()?.(domEvent({key: 'Enter'}, target));
				if (!multiline) {
					props.onChange?.(domEvent({}, target));
					if (form) form.submit();
					else if (!takesEnter()) dismissMobileKeyboard();
				}
			},
			onKeyDown: (event: any) => {
				const plain = !event.modifiers?.control && !event.modifiers?.platform;
				if (/^(enter|return)$/i.test(event.key) && plain) return;
				handler()?.(domEvent(event, target));
			},
			onKeyUp: (event: any) => props.onKeyup?.(domEvent(event, target)),
			onFocus: () => {
				focus?.onFocus();
				props.onFocus?.(domEvent({}, target));
			},
			onBlur: () => {
				focus?.onBlur();
				props.onChange?.(domEvent({}, target));
				props.onBlur?.(domEvent({}, target));
			},
			onSelectionChange: ({start, end}: {start: number; end: number}) => {
				target.selectionStart = start;
				target.selectionEnd = end;
			},
			onPaste: (event: any) => props.onPaste?.(pasteEvent(event, target)),
		},
	};
}

/** Opens the browser's own picker for a file or a color. */
function pickNative(props: any) {
	const input = document.createElement('input');
	input.type = props.type;
	if (props.accept) input.accept = props.accept;
	if (props.multiple) input.multiple = true;
	if (props.modelValue ?? props.value) if (props.type === 'color') input.value = props.modelValue ?? props.value;
	input.addEventListener(props.type === 'color' ? 'input' : 'change', () => {
		if (props.type === 'color') props.onUpdateModelValue?.(input.value);
		const event = {...domEvent({}, input), target: input, currentTarget: input};
		props.onInput?.(event);
		props.onChange?.(event);
	});
	input.click();
}

export function HtmlInput(props: any): JSX.Element {
	const type = untracked(() => props.type ?? 'text');
	if (type === 'file' || type === 'color') {
		const field = type === 'file' ? fileInput(props) : null;
		const pick = () => (field ? field.click() : pickNative(props));
		const control = {click: pick, focus: pick, toggle: pick, value: '', set files(_: any) {}};
		props.ref?.(control);
		const label = LabelContext();
		if (label) label.control = control;
		if (props.id) cleanup(registerInput(props.id, control));
		if (type === 'file') return field;
		return (
			<View
				class={cx('border-border', props.class)}
				style={props.style}
				testID={props.testID}
				accessibilityLabel={props.accessibilityLabel}
				onPress={() => pickNative(props)}
			/>
		);
	}
	if (type === 'checkbox' || type === 'radio') {
		const checked = () =>
			type === 'radio'
				? props.modelValue === props.value
				: Array.isArray(props.modelValue)
					? props.modelValue.includes(props.value)
					: !!(props.modelValue ?? props.checked);
		const toggle = () => {
			if (props.disabled) return;
			const next = !checked();
			const list = props.modelValue;
			props.onUpdateModelValue?.(
				type === 'radio' ? props.value : Array.isArray(list) ? (next ? [...list, props.value] : list.filter((item: any) => item !== props.value)) : next
			);
			props.onChange?.({...domEvent(), target: {checked: next, value: props.value}});
		};
		const label = LabelContext();
		if (label) label.control = {toggle};
		return (
			<Checkbox
				checked={checked()}
				disabled={!!props.disabled}
				testID={props.testID}
				accessibilityLabel={controlName(props, props.id, label)}
				onChange={toggle}
				class={cx(
					'size-[13px] shrink-0 items-center justify-center border border-input bg-background checked:border-primary checked:bg-primary',
					type === 'radio' ? 'rounded-full' : 'rounded-[2.5px]',
					props.class
				)}
				indicator={
					<Image
						class='size-[11px] tint-current text-primary-foreground'
						src={svgUrl(
							'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" fill="none" stroke="white" stroke-width="2"><path d="m2.5 6.5 2.5 2.5 4.5-6"/></svg>'
						)}
					/>
				}
			/>
		);
	}
	if (!realPage && (type === 'date' || type === 'datetime-local')) return <DateInput {...props} />;
	const {host} = fieldProps(props, false);
	return <Input {...host} class={cx('border-border outline-none placeholder:text-muted-foreground', props.class)} />;
}

const DATE = /^(\d\d?)([./])(\d\d?)\2(\d{4})(?:,? +(\d\d?):(\d\d)(?::(\d\d))? *([ap]m)?)?$/i;
const two = (value: string | number) => String(value).padStart(2, '0');

export function shownDate(value: string, language = 'en'): string {
	const [, year, month, day, hour, minute, second] = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d))?)?/.exec(value) ?? [];
	if (!year) return '';
	const german = language === 'de';
	const date = german ? `${day}.${month}.${year}` : `${month}/${day}/${year}`;
	if (!hour) return date;
	const time = `${german ? hour : two(Number(hour) % 12 || 12)}:${minute}${second ? `:${second}` : ''}`;
	return `${date}, ${time}${german ? '' : Number(hour) < 12 ? ' AM' : ' PM'}`;
}

export function storedDate(text: string, withTime: boolean, language = 'en'): string | null {
	const [, first, separator, last, year, hour, minute, second, half] = DATE.exec(text.trim()) ?? [];
	const german = language === 'de';
	if (!Number(year) || (!german && separator !== '/') || withTime !== !!hour) return null;
	const [month, day] = german ? [last, first] : [first, last];
	const date = `${year}-${two(month)}-${two(day)}`;
	const calendar = new Date(date + 'T00:00:00Z');
	if (calendar.getUTCFullYear() !== Number(year) || calendar.getUTCMonth() + 1 !== Number(month) || calendar.getUTCDate() !== Number(day)) return null;
	if (!withTime) return date;
	if (half && (Number(hour) < 1 || Number(hour) > 12)) return null;
	const hours = half ? (Number(hour) % 12) + (/p/i.test(half) ? 12 : 0) : Number(hour);
	const value = `${date}T${two(hours)}:${minute}${second ? `:${second}` : ''}`;
	const local = new Date(value);
	if (local.getHours() !== hours || local.getMinutes() !== Number(minute) || local.getSeconds() !== Number(second ?? 0) || local.getDate() !== Number(day)) return null;
	return value;
}

export function DateInput(props: any): JSX.Element {
	const withTime = untracked(() => props.type) === 'datetime-local';
	const typed = signal<string | null>(null);
	const Field = props.field ?? HtmlInput;
	return (
		<Field
			{...props}
			type='text'
			modelValue={typed() ?? shownDate(String(props.modelValue ?? ''), props.language)}
			onUpdateModelValue={(text: string) => {
				const value = text ? storedDate(text, withTime, props.language) : '';
				typed.set(text || null);
				props.onValidityChange?.(value !== null);
				if (value !== null) props.onUpdateModelValue?.(value);
			}}
			onBlur={(event: any) => {
				const text = typed();
				if (text && storedDate(text, withTime, props.language)) typed.set(null);
				props.onBlur?.(event);
			}}
		/>
	);
}

export function HtmlTextarea(props: any): JSX.Element {
	const {host} = fieldProps(props, true);
	return <Input {...host} class={cx('border-border outline-none', props.class)} />;
}
export const HtmlOption = (props: any): JSX.Element => <Text>{props.children}</Text>;
export const HtmlDatalist = (): JSX.Element => null;

/** On native the interface has no network of its own: the host fetches same-origin http(s) images. Data and blob URLs load directly. */
export function imageNeedsFetch(src: string | undefined, origin: string): boolean {
	if (!src || /^(data|blob):/.test(src)) return false;
	try {
		return new URL(src).origin === origin;
	} catch {
		return false;
	}
}

/** A native image loads through the host's fetch, which attaches the session's cookie; the interface itself has no network access. */
function withSession(address: Accessor<string | undefined>): Accessor<string | undefined> {
	const url = signal<string | undefined>(undefined);
	const ours = (src?: string) => imageNeedsFetch(src, window.location.origin);
	effect(() => {
		const src = address();
		if (!ours(src)) return;
		const controller = new AbortController();
		let made: string | undefined;
		imageBlob(src!, controller.signal)
			.then(blob => {
				if (!controller.signal.aborted) url.set((made = URL.createObjectURL(blob)));
			})
			.catch(error => {
				if (!controller.signal.aborted) console.warn(`image ${src} failed:`, error);
			});
		cleanup(() => {
			controller.abort();
			url.set(undefined);
			if (made) URL.revokeObjectURL(made);
		});
	});
	return () => (ours(address()) ? url() : address());
}

/** The size of a loaded image on native; a browser finds it itself. `fit` is for an image in a view that wraps it: a width there would leave empty bands beside or below an image that the view or a `max-h-` makes smaller. */
export function imageSize(classes: string, natural: {width: number; height: number}, fit = false) {
	const aspectRatio = natural.width / natural.height;
	if (fit) return {maxWidth: natural.width, aspectRatio};
	const hasWidth = /(^|\s)(w-|size-|absolute|flex-1)/.test(classes);
	const hasHeight = /(^|\s)(h-|size-|absolute|aspect-)/.test(classes);
	if (hasWidth && hasHeight) return undefined;
	return hasWidth || hasHeight ? {aspectRatio} : {width: natural.width, aspectRatio};
}

export function HtmlImg(props: any): JSX.Element {
	if (PlainText()) return null;
	const natural = signal<{width: number; height: number} | null>(null);
	const address = memo(() => {
		const src = props.src;
		if (!src) return src;
		if (!imageSrcAllowed(src, window.location.origin, native)) return undefined;
		if (realPage) return src;
		try {
			return /^(data|blob|https?):/.test(src) ? src : new URL(src, window.location.origin).href;
		} catch {
			return undefined;
		}
	});
	const source = native ? withSession(address) : address;
	const size = () => {
		const at = natural();
		return realPage || !at ? undefined : imageSize(cx(props.class), at, props.fit);
	};
	return (
		<Image
			{...attributes(props)}
			src={source()}
			class={cx('shrink max-w-full border-border', !realPage && 'object-fill', props.class)}
			style={[size(), css(props.style)]}
			testID={props.testID}
			accessibilityLabel={props.alt || undefined}
			accessibilityElementsHidden={!props.alt}
			onLoad={event => {
				natural.set(event.size);
				props.onLoad?.(event);
			}}
			onError={event => props.onError?.(event)}
		/>
	);
}

const own = (classes: string) => classes.replace(/(^|\s)(fill|stroke)-\S+/g, ' ');
const SIZES: Record<string, string> = {xs: '12px', sm: '14px', base: '16px', lg: '18px'};
const WEIGHTS: Record<string, number> = {medium: 500, semibold: 600, bold: 700};

/** A theme color's value: `primary`, `muted-foreground/20`, `current`. */
export function paint(name: string): string | null {
	const [color, opacity] = name.split('/');
	if (color === 'current') return 'currentColor';
	if (color === 'transparent' || color === 'none') return color;
	if (!(color in theme.cssVars.light)) return null;
	const value = String(token(color as any));
	return opacity
		? `${value.slice(0, 7)}${Math.round(Number(opacity) * 2.55)
				.toString(16)
				.padStart(2, '0')}`
		: value;
}

/** The style attribute that Tailwind classes on an element inside an svg stand for. */
export function svgClass(classes: any): string {
	const style: string[] = [];
	for (const name of cx(classes).split(/\s+/)) {
		const [, kind, value] = /^(text|fill|stroke|font|opacity)-(.+)$/.exec(name) ?? [];
		if (!kind) continue;
		const size = /^\[([\d.]+px)\]$/.exec(value)?.[1] ?? SIZES[value];
		if (kind === 'text' && size) style.push(`font-size:${size}`);
		else if (kind === 'font') style.push(value === 'mono' ? 'font-family:monospace' : `font-weight:${WEIGHTS[value] ?? 400}`);
		else if (kind === 'opacity') style.push(`opacity:${Number(value) / 100}`);
		else if (kind === 'stroke' && /^\d/.test(value)) style.push(`stroke-width:${value}`);
		else if (paint(value)) style.push(`${kind === 'text' ? 'color' : kind}:${paint(value)}`);
	}
	return style.length ? ` style="${style.join(';')}"` : '';
}
export const svgText = (value: any) =>
	String(value ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');

const font = signal('');

/** One style attribute per tag, theme variables as colors, and the app's font where there is text. */
function drawable(markup: string): string {
	let out = markup.replace(/<[a-zA-Z][^>]*>/g, tag => {
		const styles = [...tag.matchAll(/\sstyle="([^"]*)"/g)].map(match => match[1]);
		return styles.length > 1 ? tag.replace(/\sstyle="[^"]*"/g, '').replace(/^<[\w-]+/, start => `${start} style="${styles.join(';')}"`) : tag;
	});
	out = out.replace(/var\(--([\w-]+)\)/g, (all, name) => paint(name) ?? all);
	if (/<text/.test(out)) {
		if (!font()) import('../lib/outfit').then(module => font.set(module.default));
		out = out.replace(
			/<svg[^>]*>/,
			start =>
				`${start}<style>@font-face{font-family:Outfit;font-weight:100 900;src:url(data:font/woff2;base64,${font()})}text{font-family:${svgText(themed().font ?? 'Outfit,sans-serif')};letter-spacing:${themed().tracking}em}</style>`
		);
	}
	return out;
}

type Listeners = Record<string, (event: any) => void>;
const listening = new Map<number, Listeners>();
let listeners = 0;

/** The attribute that gives a shape inside an svg its listeners: a picture has no elements to listen on. */
export function svgOn(on: Listeners): string {
	listening.set(++listeners, on);
	return ` data-on="${listeners}"`;
}

interface Shape {
	on: Listeners;
	hit: (x: number, y: number) => boolean;
}

function shapes(markup: string): Shape[] {
	const context = window.document.createElement('canvas').getContext('2d');
	return [...markup.matchAll(/<(rect|circle|path)([^>]*?)\sdata-on="(\d+)"([^>]*)>/g)].map(([, tag, before, id, after]) => {
		const attribute = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(before + after)?.[1] ?? '';
		const number = (name: string) => Number(attribute(name));
		const on = listening.get(Number(id)) ?? {};
		if (tag === 'rect') return {on, hit: (x, y) => x >= number('x') && x <= number('x') + number('width') && y >= number('y') && y <= number('y') + number('height')};
		if (tag === 'circle') {
			const stroke = attribute('fill') === 'none' ? number('stroke-width') / 2 : Infinity;
			return {
				on,
				hit: (x, y) =>
					Number.isFinite(stroke)
						? Math.abs(Math.hypot(x - number('cx'), y - number('cy')) - number('r')) <= stroke
						: Math.hypot(x - number('cx'), y - number('cy')) <= number('r'),
			};
		}
		const path = new window.Path2D(attribute('d'));
		return {on, hit: (x, y) => context.isPointInPath(path, x, y, attribute('fill-rule') === 'evenodd' ? 'evenodd' : 'nonzero')};
	});
}

/** Finds the shape under the pointer of a drawn svg and calls its listeners. */
function pointing(props: any, markup: () => string) {
	const touch = window.matchMedia('(pointer: coarse)').matches;
	let drawn: number[] = [];
	const ids = () => [...markup().matchAll(/data-on="(\d+)"/g)].map(match => Number(match[1]));
	const forget = (gone: number[]) => gone.forEach(id => listening.delete(id));
	effect(() => {
		const now = ids();
		forget(drawn.filter(id => !now.includes(id)));
		drawn = now;
	});
	cleanup(() => forget(drawn));
	const targets = memo(() => (/data-on=/.test(markup()) ? shapes(markup()) : []));
	const box = signal({width: 0, height: 0});
	const at = (event: any) => {
		const [left, top, width, height] = (/viewBox="([^"]*)"/.exec(markup())?.[1] ?? '').split(/[\s,]+/).map(Number);
		if (!width || !untracked(box).width) return undefined;
		const {width: w, height: h} = untracked(box);
		const scale = Math.min(w / width, h / height);
		const x = (event.position.x - (w - width * scale) / 2) / scale + left;
		const y = (event.position.y - (h - height * scale) / 2) / scale + top;
		return untracked(targets).findLast(shape => shape.hit(x, y));
	};
	return {
		onLayout: (event: any) => {
			box.set(event.bounds.size);
			props.onLayout?.(event);
		},
		onMouseMove: (event: any) => {
			if (touch) return;
			props.onMouseMove?.(domEvent(event));
			at(event)?.on.mousemove?.(domEvent(event));
		},
		onPress: (event: any) => {
			props.onClick?.(domEvent(event));
			const on = at(event)?.on;
			if (on) (on.click ?? on.mousemove)?.(domEvent(event));
			else props.onMouseLeave?.(event);
		},
	};
}

/** Markup with `currentColor` and theme variables, drawn as a picture: tinted when it has one color. */
export function Svg(props: any): JSX.Element {
	if (PlainText()) return null;
	const inHost = useIconClass();
	const markup = memo(() => drawable(/xmlns=/.test(props.markup) ? props.markup : props.markup.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')));
	const pointer = /data-on=/.test(untracked(markup)) || props.onMouseMove || props.onClick ? pointing(props, markup) : {onLayout: props.onLayout};
	const single = () => !/(fill|stroke|color|stop-color)(=["']?|:\s*)(#|rgb|hsl|oklch|url|white|black)/i.test(markup());
	const size = () => {
		const [width, height] = ['width', 'height'].map(name => Number(new RegExp(`^<svg[^>]*\\s${name}="([\\d.]+)"`).exec(markup())?.[1]));
		return width && height && !/(^|\s)(size|w|h)-/.test(cx(props.class)) ? {width, height} : undefined;
	};
	const color = () => /(?:^|\s)text-([a-z][\w/-]*)/.exec(cx(props.class).replace(/text-(xs|sm|base|lg)\b/g, ''))?.[1];
	const source = memo(() =>
		svgUrl(
			markup()
				.replace(/\sdata-on="\d+"/g, '')
				.replace('<svg', `<svg color="${single() ? 'black' : ((color() && paint(color()!)) ?? paint('foreground')!)}"`)
		)
	);
	return (
		<Image
			src={source()}
			class={cx('shrink-0 object-contain border-border', single() ? 'tint-current' : '', inHost(own(cx(props.class))))}
			style={[size(), css(props.style)]}
			testID={props.testID}
			ref={props.ref}
			role={props.role === 'img' ? 'image' : undefined}
			accessibilityLabel={props.accessibilityLabel}
			accessibilityElementsHidden={!props.accessibilityLabel}
			onMouseLeave={props.onMouseLeave}
			{...pointer}
		/>
	);
}

export function HtmlIframe(props: any): JSX.Element {
	if (!canRenderSandboxedHtml()) return <View class={props.class} />;
	return (
		<WebView
			html={props.srcdoc}
			src={props.srcdoc ? undefined : props.src}
			class={props.class}
			ref={props.ref}
			accessibilityLabel={props.accessibilityHint}
			{...({} as any)}
		/>
	);
}

const DetailsContext = context<{open: Signal<boolean>} | null>(null);
export function HtmlDetails(props: any): JSX.Element {
	const open = signal(untracked(() => !!props.open));
	return (
		<View class={cx('shrink block border-border', props.class)} testID={props.testID}>
			<DetailsContext.Provider value={{open}}>
				<DetailsBody>{props.children}</DetailsBody>
			</DetailsContext.Provider>
		</View>
	);
}
function DetailsBody(props: {children?: any}): JSX.Element {
	const details = DetailsContext();
	const [summary, ...rest] = [props.children].flat();
	return (
		<>
			{summary}
			<View class={details?.open() ? 'block' : 'hidden'}>{rest}</View>
		</>
	);
}
export function HtmlSummary(props: any): JSX.Element {
	const details = DetailsContext();
	return (
		<View
			class={cx('border-border', props.class)}
			role='button'
			focusable
			accessibilityState={{expanded: details?.open()}}
			onPress={() => details?.open.update(open => !open)}
		>
			{props.children}
		</View>
	);
}
/** A part of a table as the browser's own element, which lays out the columns itself. */
const realPart = (element: any) =>
	function RealPart(props: any): JSX.Element {
		return (
			<View
				{...hostProps(props)}
				class={cx('border-border', props.class)}
				style={css(props.style)}
				onPress={props.onClick ? (event: any) => props.onClick(domEvent(event)) : undefined}
				web={{element}}
			>
				{props.children}
			</View>
		);
	};

interface Column {
	max: number;
	min: number;
	fixed: boolean;
}
interface TableState {
	template: Accessor<string>;
	measuring: Accessor<'max' | 'min' | null>;
	grow: (columns: number) => void;
	report: (column: number, span: number, width: number, fixed: boolean) => void;
	restart: () => void;
}
interface Section {
	kind: 'head' | 'body' | 'foot';
	class: () => string;
	rows: Signal<symbol[]>;
}
interface Row {
	class: () => string;
	cells: Signal<{id: symbol; span: number}[]>;
	hovered: Signal<boolean>;
	press?: (event: any) => void;
	section: Section | null;
	first: () => boolean;
	last: () => boolean;
	testID?: string;
}
const TableContext = context<TableState | null>(null);
const SectionContext = context<Section | null>(null);
const RowContext = context<Row | null>(null);

const RoomContext = context<Accessor<number> | null>(null);

/** Scrolls sideways what is wider than it; what is narrower fills it. */
export function WideScroll(props: any): JSX.Element {
	const width = signal(0);
	const outer = RoomContext();
	const room = () => Math.min(width(), outer?.() || Infinity);
	const vertical = () => /max-h-|(^|\s)h-|flex-1/.test(cx(props.class));
	if (realPage)
		return (
			<View
				class={cx('block shrink overflow-auto', props.class)}
				testID={props.testID}
				ref={props.ref}
				role={props.role}
				accessibilityLabel={props.accessibilityLabel}
			>
				<View class={cx('w-min min-w-full', props.contentClass)}>{props.children}</View>
			</View>
		);
	const wide = () => (
		<Scroll
			horizontal
			class={vertical() ? 'shrink-0' : cx('shrink', props.class)}
			testID={vertical() ? undefined : props.testID}
			ref={props.ref}
			role={props.role}
			accessibilityLabel={props.accessibilityLabel}
			onLayout={event => width.set(event.bounds.size.width - (/(^|\s)border(\s|$)/.test(cx(props.class)) ? 2 : 0))}
		>
			<View class={cx('w-min', props.contentClass)} style={{minWidth: room()}}>
				<RoomContext.Provider value={room}>{props.children}</RoomContext.Provider>
			</View>
		</Scroll>
	);
	return (
		<If when={vertical()} else={wide()}>
			<Scroll keyboardShouldPersistTaps='handled' class={cx(props.class)} testID={props.testID}>
				{wide()}
			</Scroll>
		</If>
	);
}

function GridTable(props: any): JSX.Element {
	const phase = signal<'max' | 'min' | null>('max');
	const columns = signal<Column[]>([]);
	const count = signal(1);
	const room = RoomContext();
	const own = signal(0);
	const least = () =>
		Number(/(?:^|\s)min-w-\[([\d.]+)rem\]/.exec(cx(props.class))?.[1] ?? 0) * 16 || Number(/(?:^|\s)min-w-\[(\d+)px\]/.exec(cx(props.class))?.[1] ?? 0);
	const available = () => Math.max(room?.() || own(), least());
	const table = new Map<number, Column>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const settle = () => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			columns.set([...table.entries()].sort((a, b) => a[0] - b[0]).map(([, column]) => ({...column})));
			const total = columns().reduce((sum, column) => sum + column.max, 0);
			if (phase() === 'max' && total > available() + 1 && available()) phase.set('min');
			else phase.set(null);
		}, 0);
	};
	cleanup(() => clearTimeout(timer));
	const state: TableState = {
		measuring: phase,
		template: memo(() => {
			const measuring = phase();
			if (measuring) return `repeat(${count()}, ${measuring}-content)`;
			const list = columns();
			const max = list.reduce((sum, column) => sum + column.max, 0);
			const min = list.reduce((sum, column) => sum + column.min, 0);
			const room = available();
			if (max <= room) {
				const flexible = list.filter(column => !column.fixed).reduce((sum, column) => sum + column.max, 0);
				return list.map(column => `${column.fixed && flexible ? column.max : column.max + ((room - max) * column.max) / (flexible || max || 1)}px`).join(' ');
			}
			const share = max > min ? Math.max(0, Math.min(1, (room - min) / (max - min))) : 0;
			return list.map(column => `${column.min + (column.max - column.min) * share}px`).join(' ');
		}),
		grow: total => {
			if (total <= untracked(count)) return;
			table.clear();
			count.set(total);
		},
		report: (index, span, width, fixed) => {
			if (span !== 1) return;
			const measuring = untracked(phase);
			if (!measuring) return;
			const column = table.get(index) ?? {max: 0, min: 0, fixed: false};
			column[measuring] = Math.max(column[measuring], width);
			column.fixed ||= fixed;
			table.set(index, column);
			settle();
		},
		restart: () => {
			if (untracked(phase) === 'max') return;
			table.clear();
			phase.set('max');
		},
	};
	return (
		<View
			class={cx('shrink border-border', String(cx(props.class)).replace(/(^|\s)(table-\S+|caption-\S+|border-collapse)/g, ' '))}
			style={css(props.style)}
			testID={props.testID}
			onLayout={event => own.set(event.bounds.size.width)}
			role='table'
		>
			<TableContext.Provider value={state}>
				<View class='grid content-start' style={{gridTemplateColumns: state.template()}}>
					{props.children}
				</View>
			</TableContext.Provider>
		</View>
	);
}

export const HtmlTable = realPage ? realPart('table') : GridTable;

const section = (kind: Section['kind']) => {
	const Part = realPage ? realPart(`t${kind}`) : null;
	return function HtmlSection(props: any): JSX.Element {
		return (
			<SectionContext.Provider value={{kind, class: () => cx(props.class), rows: signal<symbol[]>([])}}>
				{Part ? <Part {...props} /> : props.children}
			</SectionContext.Provider>
		);
	};
};
export const useSection = () => SectionContext();
export const HtmlThead = section('head');
export const HtmlTbody = section('body');
export const HtmlTfoot = section('foot');

function GridRow(props: any): JSX.Element {
	const id = Symbol('row');
	const own = SectionContext();
	const table = TableContext();
	own?.rows.update(rows => [...rows, id]);
	table?.restart();
	cleanup(() => own?.rows.update(rows => rows.filter(row => row !== id)));
	const row: Row = {
		class: () => cx(own?.kind === 'head' ? own.class() : '', props.class),
		cells: signal<{id: symbol; span: number}[]>([]),
		hovered: signal(false),
		get press() {
			return props.onClick ? (event: any) => props.onClick(domEvent(event)) : undefined;
		},
		section: own,
		first: () => own?.rows()[0] === id,
		last: () => own?.rows().at(-1) === id,
		testID: props.testID,
	};
	return <RowContext.Provider value={row}>{props.children}</RowContext.Provider>;
}
export const HtmlTr = realPage ? realPart('tr') : GridRow;

const BOX = /^(?:dark:)?(bg-|border|opacity-|transition|text-|font-|uppercase|tracking-|align-|cursor-|divide-|leading-)/;

function rowClass(row: Row): string {
	const out: string[] = [];
	const divide =
		row.section?.kind === 'body'
			? row.section
					.class()
					.split(/\s+/)
					.filter(name => name.startsWith('divide-'))
			: [];
	if (divide.length && !row.first()) out.push('border-t border-border', ...divide.filter(name => name !== 'divide-y').map(name => name.replace('divide-', 'border-')));
	for (const name of row.class().split(/\s+/)) {
		const [, state, base] = /^(?:(hover|last|first):)?(.*)$/.exec(name)!;
		if (!BOX.test(base)) continue;
		if (state === 'hover' ? row.hovered() : state === 'last' ? row.last() : state === 'first' ? row.first() : true) out.push(base);
	}
	return out.join(' ');
}

const cell = (heading: boolean) =>
	function HtmlCell(props: any): JSX.Element {
		const table = TableContext();
		const row = RowContext();
		const id = Symbol('cell');
		const span = Number(untracked(() => props.colspan ?? 1));
		row?.cells.update(cells => [...cells, {id, span}]);
		cleanup(() => row?.cells.update(cells => cells.filter(item => item.id !== id)));
		const column = () => {
			let at = 0;
			for (const item of row?.cells() ?? []) {
				if (item.id === id) return at;
				at += item.span;
			}
			return at;
		};
		effect(() => table?.grow(column() + (span > 30 ? 1 : span)));
		const own = () => cx(props.class);
		const all = () => `${row ? rowClass(row) : ''} ${own()}`;
		const vertical = () => (/(^|\s)align-top/.test(all()) ? 'justify-start' : /(^|\s)align-bottom/.test(all()) ? 'justify-end' : 'justify-center');
		const horizontal = () =>
			/(^|\s)text-right/.test(all())
				? 'items-end text-right'
				: /(^|\s)text-center/.test(all())
					? 'items-center text-center'
					: heading && !/(^|\s)text-left/.test(all())
						? 'items-center text-center'
						: span > 1 || /(^|\s)max-w-/.test(own())
							? 'items-stretch'
							: 'items-start';
		const first = () => column() === 0;
		let widest = 0;
		return (
			<View
				role={heading ? 'columnheader' : 'cell'}
				testID={props.testID ?? (first() ? row?.testID : undefined)}
				tooltip={props.tooltip}
				class={cx(
					'min-w-0 flex flex-col border-border',
					all()
						.replace(/(^|\s)align-\S+/g, ' ')
						.replace(/(^|\s)space-y-/g, '$1gap-y-'),
					vertical(),
					horizontal()
				)}
				style={[css(props.style), {gridColumn: span > 1 ? (span > 30 ? '1 / -1' : `span ${span}`) : undefined}]}
				onPress={props.onClick ? (event: any) => props.onClick(domEvent(event)) : row?.press}
				onMouseEnter={() => row?.hovered.set(true)}
				onMouseLeave={() => row?.hovered.set(false)}
				onLayout={event => {
					const width = event.bounds.size.width;
					if (untracked(() => table?.measuring()) === 'max') widest = width;
					table?.report(untracked(column), span, props.nowrap ? Math.max(width, widest) : width, /(^|\s)w-/.test(own()));
				}}
			>
				{props.children}
			</View>
		);
	};
export const HtmlTh = realPage ? realPart('th') : cell(true);
export const HtmlTd = realPage ? realPart('td') : cell(false);
/** Wrapping items in a cell. NSH counts them as one line in a table's narrowest layout, so they are stacked while that is measured. */
export function WrapRow(props: any): JSX.Element {
	const table = TableContext();
	return <View class={cx('flex flex-wrap', props.class, table?.measuring() === 'min' ? 'flex-col' : '')}>{props.children}</View>;
}
function GridCaption(props: any): JSX.Element {
	return (
		<View class={cx('text-center', props.class)} style={{gridColumn: '1 / -1'}}>
			{props.children}
		</View>
	);
}

export const HtmlCaption = realPage ? realPart('caption') : GridCaption;

const TAGS: Record<string, any> = {button: HtmlButton, a: HtmlA, img: HtmlImg, input: HtmlInput, form: HtmlForm, label: HtmlLabel};

export function tagFor(name: string): any {
	return TAGS[name] ?? (/^(h\d|p|span|strong|em|code)$/.test(name) ? Text : HtmlDiv);
}

export {Markup} from './markup';
