// NSH's popups over the browser's top layer: `popover` for menus and popovers, `<dialog>` for dialogs and sheets.
import {children, createEffect, onCleanup, Show} from 'solid-js';
import type {JSX} from 'solid-js';
import {insert} from 'solid-js/web';
import {bindStyle, pressedBy} from './host';
import {View} from './nsh';
import {place} from './place';
import {bind, context, signal, untracked} from './reactivity';

type Props = Record<string, any>;

interface Open {
	element: HTMLElement;
	anchor: HTMLElement;
}
const stack: Open[] = [];

const CloseContext = context<(() => void) | null>(null);
const ITEMS = '[data-menu-item]:not(:disabled)';

/** Moves the focus through the items of a menu, by arrow or by what an item starts with. */
function moveFocus(menu: HTMLElement, key: string): boolean {
	const items = [...menu.querySelectorAll<HTMLElement>(ITEMS)];
	const at = items.indexOf(document.activeElement as HTMLElement);
	const next: Record<string, number> = {ArrowDown: at + 1, ArrowUp: at < 0 ? items.length - 1 : at - 1, Home: 0, End: items.length - 1};
	let item = key in next ? items[(next[key] + items.length) % items.length] : undefined;
	if (key.length === 1 && key !== ' ') {
		const rest = [...items.slice(at + 1), ...items.slice(0, at + 1)];
		item = rest.find(other => other.textContent?.trim().toLowerCase().startsWith(key.toLowerCase()));
	}
	item?.focus();
	return !!item;
}

function Panel(props: {popup: Props; anchor: HTMLElement; kind: Kind; close: () => void}): JSX.Element {
	const {popup, anchor, kind, close} = props;
	const element = document.createElement('div');
	element.popover = 'manual';
	element.tabIndex = -1;
	element.dataset.state = 'open';
	element.setAttribute('role', kind === 'popover' ? 'dialog' : anchor.getAttribute('role') === 'combobox' ? 'listbox' : 'menu');
	bind(
		() => `view popup popup-motion ${kind === 'popover' ? '' : 'popup-menu'} ${popup.popupClass ?? ''}`,
		classes => (element.className = classes)
	);
	bindStyle(element, () => popup.popupStyle);
	const closeAll = () => {
		close();
		anchor.focus();
	};
	const outer = CloseContext();
	insert(element, () => <CloseContext.Provider value={kind === 'submenu' ? outer : closeAll}>{popup.children}</CloseContext.Provider>);
	(anchor.closest('dialog') ?? document.body).append(element);
	element.showPopover();
	const stop = place(anchor, element, popup);
	const entry = {element, anchor};
	stack.push(entry);

	const pressOutside = (event: PointerEvent) => {
		const target = event.target as Element;
		const inside = [anchor, ...stack.slice(stack.indexOf(entry)).map(open => open.element)].some(part => part.contains(target));
		const dialog = target.closest('dialog');
		if (!inside && !(dialog && !dialog.contains(element))) close();
	};
	const keydown = (event: KeyboardEvent) => {
		if (stack.at(-1) !== entry) return;
		if (event.key === 'Escape' || (event.key === 'ArrowLeft' && kind === 'submenu') || (event.key === 'Tab' && kind !== 'popover')) {
			if (event.key !== 'Tab') event.preventDefault();
			event.stopPropagation();
			closeAll();
		} else if (kind !== 'popover' && !event.ctrlKey && !event.metaKey && !event.altKey && moveFocus(element, event.key)) event.preventDefault();
	};
	document.addEventListener('pointerdown', pressOutside, true);
	document.addEventListener('keydown', keydown, true);
	// The first field of a popover takes the focus itself.
	setTimeout(() => {
		if (!element.isConnected || element.contains(document.activeElement)) return;
		((kind !== 'popover' && element.querySelector<HTMLElement>('[data-menu-item][data-state=checked]')) || element).focus();
	});
	onCleanup(() => {
		stop();
		stack.splice(stack.indexOf(entry), 1);
		document.removeEventListener('pointerdown', pressOutside, true);
		document.removeEventListener('keydown', keydown, true);
		element.remove();
	});
	return null;
}

type Kind = 'popover' | 'menu' | 'submenu';

const popup = (kind: Kind) =>
	function Popup(props: Props): JSX.Element {
		const trigger = children(() => props.trigger);
		const anchor = () => trigger.toArray().find((node): node is HTMLElement => node instanceof HTMLElement);
		const set = (open: boolean) => props.onOpenChange?.({open});
		createEffect(() => {
			const element = anchor();
			if (!element) return;
			const press = (event: MouseEvent) => {
				const taker = pressedBy.get(event);
				if ((taker && taker !== element) || element.getAttribute('aria-disabled') === 'true') return;
				pressedBy.set(event, element);
				set(kind === 'submenu' || !untracked(() => props.open));
			};
			const keydown = (event: KeyboardEvent) => {
				if (event.key !== (kind === 'submenu' ? 'ArrowRight' : 'ArrowDown') || kind === 'popover' || untracked(() => props.open)) return;
				event.preventDefault();
				event.stopPropagation();
				set(true);
			};
			const hover = () => kind === 'submenu' && set(true);
			element.addEventListener('click', press);
			element.addEventListener('keydown', keydown);
			element.addEventListener('pointerenter', hover);
			element.setAttribute('aria-haspopup', kind === 'popover' ? 'dialog' : element.getAttribute('role') === 'combobox' ? 'listbox' : 'menu');
			const observer = new ResizeObserver(() => props.onLayout?.({bounds: {size: {width: element.offsetWidth, height: element.offsetHeight}}}));
			observer.observe(element);
			onCleanup(() => {
				element.removeEventListener('click', press);
				element.removeEventListener('keydown', keydown);
				element.removeEventListener('pointerenter', hover);
				observer.disconnect();
			});
		});
		createEffect(() => {
			const element = anchor();
			element?.setAttribute('aria-expanded', String(!!props.open));
			if (element) element.dataset.state = props.open ? 'open' : 'closed';
		});
		return (
			<>
				{trigger()}
				<Show when={props.open && anchor()}>{element => <Panel popup={props} anchor={untracked(element)} kind={kind} close={() => set(false)} />}</Show>
			</>
		);
	};

export const Popover = popup('popover');
export const Menu = popup('menu');

const Nested = popup('submenu');
export function Submenu(props: Props): JSX.Element {
	const open = signal(false);
	return (
		<Nested
			open={open()}
			onOpenChange={(event: {open: boolean}) => open.set(event.open)}
			placement='right'
			align='start'
			popupClass='border-border bg-popover text-popover-foreground min-w-[8rem] rounded-md border p-1 shadow-md'
			trigger={props.trigger}
		>
			{props.children}
		</Nested>
	);
}

export function MenuItem(props: Props): JSX.Element {
	const close = CloseContext();
	const checkable = untracked(() => props.checked !== undefined);
	return (
		<View
			role={props.role ?? (checkable ? 'menuitemcheckbox' : 'menuitem')}
			focusable
			disabled={props.disabled}
			testID={props.testID}
			accessibilityLabel={props.accessibilityLabel}
			accessibilityState={props.role === 'option' ? {selected: !!props.checked, checked: !!props.checked} : {checked: props.checked}}
			class={props.class}
			ref={(element: HTMLElement) => (element.dataset.menuItem = '')}
			onPress={
				'onSelect' in props
					? () => {
							props.onSelect?.();
							if (props.closeOnSelect !== false) close?.();
						}
					: undefined
			}
		>
			<Show when={props.indicator}>
				<span class={`view ${props.indicatorClass}`} aria-checked={!!props.checked}>
					{props.indicator}
				</span>
			</Show>
			{props.children}
		</View>
	);
}

export const MenuSeparator = (props: Props): JSX.Element => <View role='separator' class={props.class} />;

let titles = 0;

function DialogElement(props: {dialog: Props; sheet: boolean}): JSX.Element {
	const {dialog, sheet} = props;
	const element = document.createElement('dialog');
	element.setAttribute('role', 'dialog');
	element.dataset.state = 'open';
	element.className = sheet ? 'modal sheet' : 'modal';
	if (sheet) element.dataset.side = dialog.side;
	const dismiss = (allowed: boolean) => (allowed ? dialog.onOpenChange?.({open: false}) : dialog.onCancel?.());
	insert(element, () => (
		<View class={sheet ? dialog.popupClass : dialog.class} style={sheet ? dialog.popupStyle : dialog.style} testID={dialog.testID}>
			{dialog.children}
		</View>
	));
	const active = document.activeElement as HTMLElement | null;
	const opener = stack.find(open => open.element.contains(active))?.anchor ?? active;
	document.body.append(element);
	element.showModal();
	const title = element.querySelector('h1, h2, h3');
	if (title) element.setAttribute('aria-labelledby', (title.id ||= `dialog-title-${++titles}`));
	element.addEventListener('cancel', event => {
		event.preventDefault();
		dismiss(dialog.closeOnEscape !== false);
	});
	element.addEventListener('pointerdown', event => event.target === element && dismiss(dialog.closeOnBackdropPress !== false));
	onCleanup(() => {
		element.close();
		element.remove();
		opener?.focus();
	});
	return null;
}

const modal = (sheet: boolean) =>
	function Modal(props: Props): JSX.Element {
		return (
			<Show when={props.open}>
				<DialogElement dialog={props} sheet={sheet} />
			</Show>
		);
	};
export const Dialog = modal(false);
export const Sheet = modal(true);
