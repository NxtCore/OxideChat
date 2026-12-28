// The shadcn components of legacy/components/ui, with the same classes, over nsh/base.
import {cleanup, computed as memo, context, effect, safeArea, Scroll, signal, Text, untracked, View, windowSize} from 'nsh';
import {barsPadding, bottomInset, screenHeight} from '../lib/screen';
import type {JSX, Signal} from 'nsh';
import {Dialog, Input, Menu, MenuItem, MenuSeparator, Popover, Sheet, Slider, Submenu, Switch, Tooltip, Checkbox} from 'nsh/base';
import {document, registerInput, window} from '../lib/browser';
import {nameControl} from '../lib/labels';
import {Check, ChevronDown, ChevronLeft, ChevronRight, Circle, PanelLeft, X} from '../lib/icons';
import {NuxtLink} from '../lib/nuxt';
import {attributes, realPage} from '../lib/page-parts';
import {renderSlot, useId, useModel} from '../lib/vue';
import {useMediaQuery} from '../lib/vueuse';
import {cn, raw} from '../lib/utils';
import {useMainStore} from '../stores';
import {
	DateInput,
	domEvent,
	fieldProps,
	hostProps,
	HtmlCaption,
	HtmlImg,
	HtmlTable,
	HtmlTbody,
	HtmlTd,
	HtmlTfoot,
	HtmlTh,
	HtmlThead,
	HtmlTr,
	Inside,
	useForm,
	controlName,
	useLabel,
	useSection,
	WideScroll,
} from './html';
import {IconContext, PlainText, TriggerContext, useTrigger, type Trigger} from './trigger';

export {ShadToaster} from '../lib/toast';
export {ShadRangeCalendar} from './calendar';

type Props = {children?: any; class?: any; [key: string]: any};

const box = (base: string, element?: any, role?: any) =>
	function Box(props: Props): JSX.Element {
		return (
			<View
				{...hostProps(props)}
				class={cn('border-border', base, props.class)}
				role={props.role ?? role}
				web={element ? {element} : undefined}
				onPress={props.onClick ? event => props.onClick(domEvent(event)) : undefined}
			>
				{props.children}
			</View>
		);
	};

const VARIANTS: Record<string, string> = {
	default: 'bg-primary text-primary-foreground shadow-xs hover:bg-primary/90',
	destructive: 'bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/90 focus-visible:ring-destructive dark:bg-destructive',
	outline: 'border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50',
	secondary: 'bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary/80',
	ghost: 'hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50',
	link: 'text-primary underline-offset-4 hover:underline',
};
const SIZES: Record<string, [string, string]> = {
	default: ['h-9 px-4 py-2', 'px-3'],
	sm: ['h-8 rounded-md gap-1.5 px-3', 'px-2.5'],
	lg: ['h-10 rounded-md px-6', 'px-4'],
	icon: ['size-9', ''],
	'icon-xs': ['size-6 min-h-6 min-w-6', ''],
	'icon-sm': ['size-8', ''],
	'icon-lg': ['size-10', ''],
};
const BUTTON =
	'border-border inline-flex flex-row items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all disabled:opacity-50 shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring focus-visible:ring-2';

export const buttonVariants = (options: {variant?: string; size?: string} = {}) =>
	cn(BUTTON, VARIANTS[options.variant ?? 'default'], SIZES[options.size ?? 'default'][0]);

export function ShadButton(props: Props): JSX.Element {
	const withIcon = signal(false);
	const classes = () => {
		const [size, icon] = SIZES[props.size ?? 'default'];
		return cn(BUTTON, VARIANTS[props.variant ?? 'default'], size, withIcon() ? icon : '');
	};
	if (untracked(() => props.asChild !== undefined && props.asChild !== false)) {
		const outer = useTrigger();
		return (
			<TriggerContext.Provider value={{...outer, class: () => cn(classes(), outer?.class?.(), props.class), testID: props.testID}}>
				<IconContext.Provider value={{seen: () => untracked(withIcon) || queueMicrotask(() => withIcon.set(true))}}>{props.children}</IconContext.Provider>
			</TriggerContext.Provider>
		);
	}
	const trigger = useTrigger();
	const form = useForm();
	const press = (event: any) => {
		props.onClick?.(domEvent(event));
		trigger?.press?.();
		if (form && props.type === 'submit') form.submit();
	};
	return (
		<View
			{...hostProps(props)}
			role={props.role ?? 'button'}
			focusable={!props.disabled}
			disabled={!!props.disabled}
			class={cn(classes(), props.class, trigger?.class?.())}
			onPress={press}
		>
			<Inside onIcon={() => untracked(withIcon) || queueMicrotask(() => withIcon.set(true))}>{props.children}</Inside>
		</View>
	);
}

// Form fields

interface Field {
	id: string;
	invalid: () => boolean;
	hasError: Signal<boolean>;
}
const FieldContext = context<Field | null>(null);
export const useFormField = () => FieldContext();

export function ShadFormField(props: Props): JSX.Element {
	const generated = useId();
	const field: Field = {id: untracked(() => props.id) || generated, hasError: signal(false), invalid: () => Boolean(props.invalid || props.error || field.hasError())};
	const args = {
		id: field.id,
		labelId: `${field.id}-label`,
		errorId: `${field.id}-error`,
		descriptionId: `${field.id}-description`,
		get invalid() {
			return field.invalid();
		},
	};
	return (
		<View class={cn('border-border', /(^|\s)(flex|grid|inline-flex)(\s|$)/.test(cn(props.class)) ? '' : 'block', props.class)} testID={props.testID}>
			<FieldContext.Provider value={field}>
				{renderSlot(props.children, args)}
				<If when={props.error}>
					<Text class='text-xs text-destructive mt-1' role='alert'>
						{props.error}
					</Text>
				</If>
			</FieldContext.Provider>
		</View>
	);
}

export function ShadFormFieldDescription(props: Props): JSX.Element {
	return <Text class={cn('text-xs text-muted-foreground', props.class)}>{props.children}</Text>;
}

export function ShadFormFieldError(props: Props): JSX.Element {
	const field = FieldContext();
	field?.hasError.set(true);
	cleanup(() => field?.hasError.set(false));
	return (
		<Text class={cn('text-xs text-destructive', props.class)} role='alert'>
			{props.children ?? props.message}
		</Text>
	);
}

export function ShadLabel(props: Props): JSX.Element {
	const field = FieldContext();
	const focus = () => {
		const control: any = window && getControl(props.for ?? field?.id);
		if (control?.toggle) control.toggle();
		else control?.focus?.();
	};
	const host = hostProps(props);
	const named = (node: any) => {
		host.ref(node);
		nameControl(props.for ?? field?.id, node);
	};
	return (
		<View
			{...host}
			ref={named}
			accessibilityElementsHidden={!!(props.for ?? field?.id)}
			class={cn('border-border flex items-center gap-2 text-sm leading-none font-medium select-none', props.class)}
			onPress={focus}
			focusable={false}
		>
			{props.children}
		</View>
	);
}

const controls = new Map<string, any>();
const getControl = (id?: string) => (id ? controls.get(id) : undefined);

function control(id: string | undefined, api: any) {
	if (!id) return;
	controls.set(id, api);
	const stop = registerInput(id, api);
	cleanup(() => {
		stop();
		if (controls.get(id) === api) controls.delete(id);
	});
}

const RING = 'focus-visible:border-ring focus-visible:ring-ring focus-visible:ring-2';
const invalidClass = (invalid: any) => (invalid ? 'border-destructive ring-destructive/40 focus-visible:border-destructive focus-visible:ring-destructive/40' : '');

/** Set in a popover: its first field takes the focus when it opens, as reka's focus trap does. */
const FirstField = context<{taken: boolean} | null>(null);

const field = (multiline: boolean, base: string) =>
	function ShadField(props: Props): JSX.Element {
		if (!realPage && /^date/.test(untracked(() => props.type) ?? '')) return <DateInput {...props} field={ShadInput} />;
		const own = FieldContext();
		const {host, target} = fieldProps(props, multiline, own?.id);
		control(untracked(() => props.id) ?? own?.id, target);
		const first = FirstField();
		if (first && !first.taken) {
			first.taken = true;
			const timer = setTimeout(() => target.focus());
			cleanup(() => clearTimeout(timer));
		}
		const invalid = () => props['aria-invalid'] ?? props.accessibilityState?.invalid ?? own?.invalid();
		return <Input {...host} class={cn(base, RING, invalidClass(invalid()), props.class)} accessibilityState={{invalid: !!invalid()}} />;
	};

export const ShadInput = field(
	false,
	'border-input placeholder:text-muted-foreground selection:bg-primary dark:bg-input/30 flex h-9 w-full min-w-0 shrink rounded-md border bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none disabled:opacity-50 md:text-sm'
);
export const ShadTextarea = field(
	true,
	'border-input placeholder:text-muted-foreground dark:bg-input/30 flex min-h-16 w-full rounded-md border bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none disabled:opacity-50 md:text-sm'
);

export function ShadSwitch(props: Props): JSX.Element {
	const own = FieldContext();
	const model = useModel(props, 'modelValue', {default: untracked(() => props.defaultValue) ?? false});
	const api = {focus: () => {}, toggle: () => !props.disabled && (model.value = !model.value)};
	control(untracked(() => props.id) ?? own?.id, api);
	const label = useLabel();
	if (label) label.control = api;
	return (
		<Switch
			nativeID={props.id ?? own?.id}
			checked={!!model.value}
			disabled={!!props.disabled}
			testID={props.testID}
			accessibilityLabel={controlName(props, props.id ?? own?.id, label)}
			onChange={({checked}) => (model.value = checked)}
			class={cn(
				'group flex flex-row h-[1.15rem] w-8 shrink-0 items-center rounded-full border shadow-xs transition-all outline-none bg-muted border-input checked:bg-primary checked:border-primary focus-visible:ring-2 focus-visible:border-ring focus-visible:ring-ring disabled:opacity-50',
				props.class
			)}
			trackClass='flex flex-row items-center size-full'
			thumbClass={cn(
				'size-3.5 rounded-full transition-transform',
				model.value ? 'bg-background dark:bg-primary-foreground translate-x-[13px]' : 'bg-foreground/70 translate-x-0.5'
			)}
		/>
	);
}

export function ShadCheckbox(props: Props): JSX.Element {
	const own = FieldContext();
	const model = useModel(props, 'modelValue', {default: untracked(() => props.defaultValue) ?? false});
	const api = {focus: () => {}, toggle: () => !props.disabled && (model.value = !model.value)};
	control(untracked(() => props.id) ?? own?.id, api);
	const label = useLabel();
	if (label) label.control = api;
	return (
		<Checkbox
			nativeID={props.id ?? own?.id}
			checked={model.value === true}
			indeterminate={model.value === 'indeterminate'}
			disabled={!!props.disabled}
			testID={props.testID}
			accessibilityLabel={controlName(props, props.id ?? own?.id, label)}
			onChange={({checked}) => (model.value = checked)}
			class={cn(
				'border-input flex items-center justify-center checked:bg-primary checked:text-primary-foreground checked:border-primary size-4 shrink-0 rounded-[4px] border shadow-xs transition-shadow outline-none focus-visible:ring-2 focus-visible:border-ring focus-visible:ring-ring disabled:opacity-50',
				props.class
			)}
			indicator={<Check class='size-3.5' />}
		/>
	);
}

export function ShadSlider(props: Props): JSX.Element {
	const value = () => [props.modelValue ?? props.defaultValue ?? [props.min ?? 0]].flat()[0];
	const first = FirstField();
	if (first) first.taken = true;
	return (
		<Slider
			value={Number(value())}
			min={Number(props.min ?? 0)}
			max={Number(props.max ?? 100)}
			step={Number(props.step ?? 1)}
			disabled={!!props.disabled}
			testID={props.testID}
			accessibilityLabel={props.accessibilityLabel}
			onChange={event => props.onUpdateModelValue?.([event.value].flat())}
			onChangeEnd={event => props.onValueCommit?.([event.value].flat())}
			class={cn('relative flex w-full items-center', props.class)}
			trackClass='relative h-2 w-full grow justify-center rounded-full bg-secondary border border-border px-2.5'
			rangeClass='h-1.5 rounded-full bg-primary shadow-[-10px_0_0_0_var(--primary)]'
			thumbClass='h-5 w-5 rounded-full border-2 border-primary bg-background transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'
		/>
	);
}

// Cards and small pieces

export const ShadCard = box('bg-card text-card-foreground flex flex-col gap-6 rounded-xl border py-6 shadow-sm');
export const ShadCardHeader = box('grid auto-rows-min items-start gap-1.5 px-6');
export const ShadCardContent = box('block px-6');
export const ShadCardFooter = box('flex items-center px-6');
export const ShadCardTitle = box('block leading-none font-semibold');
export const ShadCardDescription = box('block text-muted-foreground text-sm');
export const ShadSkeleton = box('animate-pulse rounded-md bg-primary/10');

export function ShadSeparator(props: Props): JSX.Element {
	return <View class={cn('bg-border shrink-0', props.orientation === 'vertical' ? 'h-full w-px' : 'h-px w-full', props.class)} />;
}

const BADGES: Record<string, string> = {
	default: 'border-transparent bg-primary text-primary-foreground',
	secondary: 'border-transparent bg-secondary text-secondary-foreground',
	destructive: 'border-transparent bg-destructive text-white dark:bg-destructive/60',
	outline: 'text-foreground border-border',
};
export function ShadBadge(props: Props): JSX.Element {
	return (
		<View
			{...hostProps(props)}
			class={cn(
				'inline-flex flex-row items-center justify-center rounded-md border px-2 py-0.5 text-xs font-medium w-fit whitespace-nowrap shrink-0 gap-1 overflow-hidden',
				BADGES[props.variant ?? 'default'],
				props.class
			)}
		>
			<Inside size='size-3'>{props.children}</Inside>
		</View>
	);
}

export function ShadProgressBar(props: Props): JSX.Element {
	const min = () => props.min ?? 0;
	const max = () => props.max ?? 100;
	const percentage = () => (max() - min() <= 0 ? 0 : ((Math.min(max(), Math.max(min(), props.value)) - min()) / (max() - min())) * 100);
	return (
		<View
			role='progressbar'
			accessibilityLabel={props.label}
			accessibilityValue={{min: min(), max: max(), now: Math.round(props.value), text: props.valueText}}
			testID={props.testID}
			class={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', props.class)}
		>
			<View class={cn('h-full rounded-full transition-all bg-primary', props.barClass)} style={{width: `${percentage()}%`}} />
		</View>
	);
}

export const ShadAvatar = box('relative flex size-8 shrink-0 overflow-hidden rounded-full');
export const ShadAvatarFallback = box('bg-muted flex size-full items-center justify-center rounded-full');
export const ShadAvatarImage = (props: Props): JSX.Element => <HtmlImg {...props} class={cn('aspect-square size-full', props.class)} />;

export const ShadBreadcrumb = box('flex gap-1.5 text-sm text-muted-foreground', 'nav');
export const ShadBreadcrumbList = box('flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground', 'ol');
export const ShadBreadcrumbItem = box('inline-flex flex-row items-center gap-1.5', 'li');
export const ShadBreadcrumbPage = box('font-normal text-foreground');
export function ShadBreadcrumbLink(props: Props): JSX.Element {
	return (
		<ShadBreadcrumbItem>
			<If
				when={props.to}
				else={
					<View class={cn('text-foreground', props.class)} testID={props.testID}>
						{props.children}
					</View>
				}
			>
				<NuxtLink to={props.to} class={cn('transition-colors hover:text-foreground', props.class)} testID={props.testID}>
					{props.children}
				</NuxtLink>
			</If>
		</ShadBreadcrumbItem>
	);
}

export function ShadTable(props: Props): JSX.Element {
	return (
		<WideScroll class='w-full' testID={props.testID}>
			<HtmlTable class={cn('w-full text-sm', props.class)}>{props.children}</HtmlTable>
		</WideScroll>
	);
}
export const ShadTableHeader = HtmlThead;
export const ShadTableBody = HtmlTbody;
export const ShadTableFooter = HtmlTfoot;
export function ShadTableRow(props: Props): JSX.Element {
	const head = useSection()?.kind === 'head';
	return (
		<HtmlTr
			{...attributes(props)}
			testID={props.testID}
			onClick={props.onClick}
			class={cn('hover:bg-muted/50 border-b border-border transition-colors', head ? '' : 'last:border-0', props.class)}
		>
			{props.children}
		</HtmlTr>
	);
}
export const ShadTableHead = (props: Props): JSX.Element => (
	<HtmlTh onClick={props.onClick} class={cn('text-muted-foreground h-10 px-2 text-left align-middle font-medium whitespace-nowrap', props.class)}>
		{props.children}
	</HtmlTh>
);
export const ShadTableCell = (props: Props): JSX.Element => (
	<HtmlTd
		testID={props.testID}
		colspan={props.colspan}
		nowrap={props.nowrap ?? !/whitespace-normal/.test(String(props.class))}
		onClick={props.onClick}
		class={cn('p-2 align-middle whitespace-nowrap', props.class)}
	>
		{props.children}
	</HtmlTd>
);
export const ShadTableCaption = (props: Props): JSX.Element => <HtmlCaption class={cn('text-muted-foreground mt-4 text-sm', props.class)}>{props.children}</HtmlCaption>;
export const ShadTableEmpty = (props: Props): JSX.Element => (
	<ShadTableRow>
		<ShadTableCell colspan={99} class={cn('p-4 whitespace-nowrap align-middle text-sm text-foreground', props.class)}>
			<View class='flex w-full items-center justify-center py-10'>{props.children}</View>
		</ShadTableCell>
	</ShadTableRow>
);

// Popups. The trigger opens nsh's popup in its own place and the content only says what is in it.

const POP = 'transition-all duration-150';
const HIDDEN = 'opacity-0 scale-95';

interface Popup {
	open: Signal<boolean>;
	set: (open: boolean) => void;
	content: Signal<Props | null>;
	disabled: () => boolean;
}

const openLayers = signal(0);
/** Whether any dialog, sheet, popover, menu or select is open, without querying the DOM. */
export const hasOpenLayer = () => openLayers() > 0;

function usePopup(props: Props): Popup {
	const local = signal(untracked(() => props.defaultOpen ?? false));
	const open: any = memo(() => props.open ?? local());
	const set = (value: boolean) => {
		local.set(value);
		props.onUpdateOpen?.(value);
	};
	effect(() => {
		if (!open()) return;
		openLayers.update(n => n + 1);
		cleanup(() => openLayers.update(n => n - 1));
	});
	return {open, set, content: signal<Props | null>(null), disabled: () => !!props.disabled};
}
const register = (popup: Popup | null, props: Props) => {
	popup?.content.set(props);
	return null;
};

const side = (props: Props | null, fallback: any) => (props?.side ?? fallback) as 'top' | 'bottom' | 'left' | 'right';

export const ShadTooltipProvider = (props: Props): JSX.Element => <>{props.children}</>;

const TooltipContext = context<Signal<Props | null> | null>(null);
export function ShadTooltip(props: Props): JSX.Element {
	return <TooltipContext.Provider value={signal<Props | null>(null)}>{props.children}</TooltipContext.Provider>;
}
export function ShadTooltipContent(props: Props): JSX.Element {
	TooltipContext()?.set(props);
	return null;
}
const ARROWS = {
	top: 'left-1/2 -ml-[5px] -bottom-[3px]',
	bottom: 'left-1/2 -ml-[5px] -top-[3px]',
	left: 'top-1/2 -mt-[5px] -right-[3px]',
	right: 'top-1/2 -mt-[5px] -left-[3px]',
};
function Bubble(props: {content: Props}): JSX.Element {
	const at = () => side(props.content, 'top');
	return (
		<Tooltip
			delay={0}
			disabled={!!props.content.hidden}
			placement={at()}
			align={props.content.align ?? 'center'}
			offset={(props.content.sideOffset ?? 4) + 4}
			margin={4}
			startingClass={HIDDEN}
			class={cn(
				'border-border bg-primary text-primary-foreground w-fit rounded-md px-3 py-1.5 text-xs text-balance transition-all duration-100',
				props.content.class
			)}
		>
			{props.content.children}
			<If when={!props.content.hideArrow}>
				<View class={cn('absolute bg-primary size-2.5 rotate-45 rounded-[2px]', ARROWS[at()])} />
			</If>
		</Tooltip>
	);
}
export function ShadTooltipTrigger(props: Props): JSX.Element {
	const content = TooltipContext();
	const outer = useTrigger();
	const trigger: Trigger = {...outer, tooltip: () => (content?.() ? <Bubble content={content()!} /> : undefined)};
	if (untracked(() => props.asChild !== undefined && props.asChild !== false))
		return <TriggerContext.Provider value={trigger}>{props.children}</TriggerContext.Provider>;
	return (
		<View class={cn('border-border', props.class)} focusable tooltip={trigger.tooltip?.()} testID={props.testID} onPress={props.onClick}>
			{props.children}
		</View>
	);
}

const triggerOf = (props: Props, outer: Trigger | null): JSX.Element => {
	if (untracked(() => props.asChild !== undefined && props.asChild !== false)) return <TriggerContext.Provider value={outer}>{props.children}</TriggerContext.Provider>;
	return (
		<View class={cn('border-border', props.class, outer?.class?.())} tooltip={outer?.tooltip?.()} testID={props.testID} role='button' focusable>
			{props.children}
		</View>
	);
};

const PopoverContext = context<Popup | null>(null);
const RoomContext = context<() => number | undefined>(() => undefined);
/** Gives its content the height that is free beside the popup, reka's `--reka-popover-content-available-height`. */
export function PopupRoom(props: {children: (room: () => number | undefined) => JSX.Element}): JSX.Element {
	return props.children(RoomContext());
}
export function ShadPopover(props: Props): JSX.Element {
	return <PopoverContext.Provider value={usePopup(props)}>{props.children}</PopoverContext.Provider>;
}
export function ShadPopoverContent(props: Props): JSX.Element {
	return register(PopoverContext(), props);
}
/** Replaces reka's CSS variables for the trigger's size and the room beside it. */
const measured = (value: any, width: number) =>
	raw(value)
		.replace(/(min-w|max-w|w)-(\(--reka-[a-z-]*trigger-width\)|\[var\(--reka-[a-z-]*trigger-width\)\])/g, `$1-[${width}px]`)
		.replace(/\S*max-h-(\(--reka-[a-z-]*\)|\[var\(--reka[^\]]*\])/g, '');

export function ShadPopoverTrigger(props: Props): JSX.Element {
	const popup = PopoverContext();
	const outer = useTrigger();
	const width = signal(0);
	const room = signal<number | undefined>(undefined);
	const content = () => popup?.content();
	const classes = () => raw('border-border bg-popover text-popover-foreground w-72 rounded-md border p-4 shadow-md', POP, measured(content()?.class, width()));
	const scrolls = () => /overflow-(y-)?auto/.test(classes());
	return (
		<Popover
			open={popup?.open() ?? false}
			onOpenChange={({open}) => popup?.set(open)}
			placement={side(content() ?? null, 'bottom')}
			align={content()?.align ?? 'center'}
			offset={content()?.sideOffset ?? 4}
			margin={content()?.collisionPadding ?? 0}
			onLayout={event => width.set(event.bounds.size.width)}
			onPosition={event => room.set(event.available.height)}
			popupClass={cn(scrolls() ? scrollClasses(classes())[0] : classes())}
			popupStyle={scrolls() ? {maxHeight: room()} : undefined}
			popupStartingClass={HIDDEN}
			popupEndingClass={HIDDEN}
			trigger={triggerOf(props, outer)}
		>
			<FirstField.Provider value={{taken: false}}>
				<RoomContext.Provider value={() => room()}>
					<PopupBody class={classes()} testID={content()?.testID}>
						{content()?.children}
					</PopupBody>
				</RoomContext.Provider>
			</FirstField.Provider>
		</Popover>
	);
}
function PopupBody(props: Props): JSX.Element {
	const scrolls = untracked(() => /overflow-(y-)?auto/.test(props.class));
	const body = <PopupChildren>{props.children}</PopupChildren>;
	if (!scrolls)
		return props.testID ? (
			<View class={cn(inner(props.class))} testID={props.testID}>
				{body}
			</View>
		) : (
			body
		);
	return (
		<Scroll keyboardShouldPersistTaps='handled' class='shrink' contentClass={cn(scrollClasses(props.class)[1])} testID={props.testID}>
			{body}
		</Scroll>
	);
}
const PopupChildren = (props: Props): JSX.Element => <TriggerContext.Provider value={null}>{props.children}</TriggerContext.Provider>;
const inner = (value: string) =>
	value
		.split(/\s+/)
		.filter(name => /^(flex|grid|block|gap-|space-y-|flex-col|items-|justify-)/.test(name))
		.join(' ');

/** Splits the classes of a box that scrolls into the box's and its content's. */
export function scrollClasses(value: string): [string, string] {
	const outside: string[] = [];
	const inside: string[] = [];
	for (const name of value.split(/\s+/)) {
		const base = name.replace(/^.*:/, '');
		if (/^overflow-/.test(base)) continue;
		(/^(p[xytblr]?-|gap-|space-|divide-|grid|flex$|flex-col|flex-row|block$|items-|justify-|content-)/.test(base) ? inside : outside).push(name);
	}
	return [`${outside.join(' ')} flex flex-col`, inside.join(' ') || 'block'];
}

// Menus

const MenuContext = context<Popup | null>(null);
const MENU = 'border-border bg-popover text-popover-foreground min-w-[8rem] overflow-hidden rounded-md border p-1 shadow-md';
const ITEM =
	'border-border relative flex flex-row items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none select-none focus:bg-accent focus:text-accent-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-50';

export function ShadDropdownMenu(props: Props): JSX.Element {
	return <MenuContext.Provider value={usePopup(props)}>{props.children}</MenuContext.Provider>;
}
export function ShadDropdownMenuContent(props: Props): JSX.Element {
	return register(MenuContext(), props);
}
export function ShadDropdownMenuTrigger(props: Props): JSX.Element {
	const popup = MenuContext();
	const outer = useTrigger();
	const width = signal(0);
	const content = () => popup?.content();
	return (
		<Menu
			onLayout={event => width.set(event.bounds.size.width)}
			presentation='popover'
			open={popup?.open() ?? false}
			onOpenChange={({open}) => popup?.set(open)}
			placement={side(content() ?? null, 'bottom')}
			align={content()?.align ?? 'center'}
			offset={content()?.sideOffset ?? 4}
			popupClass={cn(MENU, POP, measured(content()?.class, width()))}
			popupStartingClass={HIDDEN}
			popupEndingClass={HIDDEN}
			trigger={triggerOf(props, outer)}
		>
			<PopupChildren>{content()?.children}</PopupChildren>
		</Menu>
	);
}
const selectHandler = (props: Props, kept: Signal<boolean>) => () => {
	const event = {...domEvent(), defaultPrevented: false, preventDefault: () => kept.set(true)};
	props.onSelect?.(event);
	props.onClick?.(event);
};
export function ShadDropdownMenuItem(props: Props): JSX.Element {
	const kept = signal(false);
	const danger = () => props.variant === 'destructive';
	return (
		<MenuItem
			disabled={!!props.disabled}
			destructive={danger()}
			closeOnSelect={!kept()}
			testID={props.testID}
			accessibilityLabel={props.accessibilityLabel}
			class={cn(
				ITEM,
				danger()
					? 'text-destructive-foreground focus:bg-destructive/10 hover:bg-destructive/10 focus:text-destructive-foreground hover:text-destructive-foreground'
					: '',
				props.inset ? 'pl-8' : '',
				props.class
			)}
			onSelect={selectHandler(props, kept)}
		>
			<Inside>{props.children}</Inside>
		</MenuItem>
	);
}
export function ShadDropdownMenuCheckboxItem(props: Props): JSX.Element {
	const kept = signal(/preventDefault|prevent/.test(String(untracked(() => props.onSelect) ?? '')));
	return (
		<MenuItem
			checked={!!props.modelValue}
			disabled={!!props.disabled}
			closeOnSelect={!kept()}
			testID={props.testID}
			class={cn(ITEM, 'pl-8', props.class)}
			indicatorClass='absolute left-2 flex size-3.5 items-center justify-center opacity-0 checked:opacity-100'
			indicator={<Check class='size-4' />}
			onSelect={() => {
				selectHandler(props, kept)();
				props.onUpdateModelValue?.(!props.modelValue);
			}}
		>
			<Inside>{props.children}</Inside>
		</MenuItem>
	);
}
const RadioContext = context<Props | null>(null);
export const ShadDropdownMenuRadioGroup = (props: Props): JSX.Element => <RadioContext.Provider value={props}>{props.children}</RadioContext.Provider>;
export function ShadDropdownMenuRadioItem(props: Props): JSX.Element {
	const group = RadioContext();
	return (
		<MenuItem
			role='menuitemradio'
			checked={group?.modelValue === props.value}
			disabled={!!props.disabled}
			class={cn(ITEM, 'pl-8', props.class)}
			indicatorClass='absolute left-2 flex size-3.5 items-center justify-center opacity-0 checked:opacity-100'
			indicator={<Circle class='size-2 fill-current' />}
			onSelect={() => group?.onUpdateModelValue?.(props.value)}
		>
			<Inside>{props.children}</Inside>
		</MenuItem>
	);
}
export const ShadDropdownMenuGroup = (props: Props): JSX.Element => <View>{props.children}</View>;
export const ShadDropdownMenuLabel = (props: Props): JSX.Element => (
	<View class={cn('px-2 py-1.5 text-sm font-medium', props.inset ? 'pl-8' : '', props.class)}>{props.children}</View>
);
export const ShadDropdownMenuSeparator = (props: Props): JSX.Element => <MenuSeparator class={cn('bg-border -mx-1 my-1 h-px', props.class)} />;
export const ShadDropdownMenuShortcut = (props: Props): JSX.Element => (
	<View class={cn('text-muted-foreground ml-auto text-xs tracking-widest', props.class)}>{props.children}</View>
);

const SubContext = context<Signal<Props | null> | null>(null);
export const ShadDropdownMenuSub = (props: Props): JSX.Element => <SubContext.Provider value={signal<Props | null>(null)}>{props.children}</SubContext.Provider>;
export function ShadDropdownMenuSubContent(props: Props): JSX.Element {
	SubContext()?.set(props);
	return null;
}
export function ShadDropdownMenuSubTrigger(props: Props): JSX.Element {
	const content = SubContext();
	return (
		<Submenu
			trigger={
				<MenuItem testID={props.testID} class={cn(ITEM, 'aria-expanded:bg-accent aria-expanded:text-accent-foreground', props.class)}>
					<Inside>
						{props.children}
						<ChevronRight class='ml-auto size-4' />
					</Inside>
				</MenuItem>
			}
		>
			<PopupChildren>{content?.()?.children}</PopupChildren>
		</Submenu>
	);
}

// Select

interface Choice {
	value: any;
	props: Props;
}
interface SelectState extends Popup {
	value: () => any;
	choose: (value: any) => void;
	choices: Signal<Choice[]>;
}
const SelectContext = context<SelectState | null>(null);
const Collecting = context(false);

export function ShadSelect(props: Props): JSX.Element {
	const popup = usePopup(props);
	const model = useModel(props, 'modelValue', {default: untracked(() => props.defaultValue)});
	const state: SelectState = {...popup, value: () => model.value, choose: value => (model.value = value), choices: signal<Choice[]>([])};
	return <SelectContext.Provider value={state}>{props.children}</SelectContext.Provider>;
}
export function ShadSelectContent(props: Props): JSX.Element {
	register(SelectContext(), props);
	return <Collecting.Provider value={true}>{props.children}</Collecting.Provider>;
}
export function ShadSelectItem(props: Props): JSX.Element {
	const select = SelectContext();
	if (Collecting()) {
		const choice = {
			get value() {
				return props.value;
			},
			props,
		};
		select?.choices.update(list => [...list, choice]);
		cleanup(() => select?.choices.update(list => list.filter(item => item !== choice)));
		return null;
	}
	const chosen = () => select?.value() === props.value;
	return (
		<MenuItem
			role='option'
			checked={chosen()}
			disabled={!!props.disabled}
			testID={props.testID}
			onSelect={() => select?.choose(props.value)}
			class={cn(ITEM, 'w-full py-1.5 pr-8 pl-2', chosen() ? 'bg-accent text-accent-foreground' : '', props.class)}
		>
			<Inside>
				{props.children}
				<If when={chosen()}>
					<View class='absolute right-2 top-0 bottom-0 flex w-3.5 items-center justify-center'>
						<Check class='size-4' />
					</View>
				</If>
			</Inside>
		</MenuItem>
	);
}
export const ShadSelectGroup = (props: Props): JSX.Element => <>{props.children}</>;
export const ShadSelectLabel = (props: Props): JSX.Element =>
	Collecting() ? null : <View class={cn('px-2 py-1.5 text-sm font-medium', props.class)}>{props.children}</View>;
export const ShadSelectSeparator = (props: Props): JSX.Element => (Collecting() ? null : <MenuSeparator class={cn('bg-border -mx-1 my-1 h-px', props.class)} />);

export function ShadSelectValue(props: Props): JSX.Element {
	const select = SelectContext();
	const choice = memo(() => select?.choices().find(item => item.value === select.value()));
	const own = untracked(() => props.children);
	if (own) return own;
	return (
		<If when={choice()} else={<Text class='shrink line-clamp-1 text-muted-foreground'>{props.placeholder ?? ''}</Text>}>
			{(item: any) => (
				<PlainText.Provider value={true}>
					<View class={cn('min-w-0 shrink overflow-hidden flex flex-row items-center gap-2 whitespace-nowrap', props.class)}>{item().props.children}</View>
				</PlainText.Provider>
			)}
		</If>
	);
}
export function ShadSelectTrigger(props: Props): JSX.Element {
	const select = SelectContext();
	const own = FieldContext();
	const width = signal(0);
	const content = () => select?.content();
	const disabled = () => !!(props.disabled || select?.disabled());
	control(untracked(() => props.id) ?? own?.id, {focus: () => select?.set(true)});
	return (
		<Menu
			presentation='popover'
			open={select?.open() ?? false}
			onOpenChange={({open}) => !disabled() && select?.set(open)}
			placement={side(content() ?? null, 'bottom')}
			align={content()?.align ?? 'start'}
			offset={4}
			popupClass={cn(MENU, POP, measured(content()?.class, width()))}
			popupStyle={{minWidth: Math.max(128, width() + 2)}}
			popupStartingClass={HIDDEN}
			popupEndingClass={HIDDEN}
			onLayout={event => width.set(event.bounds.size.width)}
			trigger={
				<View
					{...hostProps(props)}
					role='combobox'
					accessibilityLabel={controlName(props, props.id ?? own?.id, null)}
					focusable={!disabled()}
					disabled={disabled()}
					class={cn(
						'border-input dark:bg-input/30 dark:hover:bg-input/50 flex w-fit items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none disabled:opacity-50',
						RING,
						props.size === 'sm' ? 'h-8' : 'h-9',
						invalidClass(own?.invalid()),
						props.class
					)}
				>
					<Inside>
						{props.children}
						<View class='flex shrink-0 items-center gap-1'>
							<ChevronDown class='size-4 opacity-50' />
						</View>
					</Inside>
				</View>
			}
		>
			<Collecting.Provider value={false}>
				<PopupChildren>{content()?.children}</PopupChildren>
			</Collecting.Provider>
		</Menu>
	);
}

// Dialogs

const DialogContext = context<Popup | null>(null);
export function ShadDialog(props: Props): JSX.Element {
	return <DialogContext.Provider value={usePopup(props)}>{props.children}</DialogContext.Provider>;
}
const opener = (popup: () => Popup | null, open: boolean) =>
	function Opener(props: Props): JSX.Element {
		const state = popup();
		const outer = useTrigger();
		if (untracked(() => props.asChild !== undefined && props.asChild !== false))
			return <TriggerContext.Provider value={{...outer, press: () => state?.set(open)}}>{props.children}</TriggerContext.Provider>;
		return (
			<View class={cn('border-border', props.class)} role='button' focusable testID={props.testID} onPress={() => state?.set(open)}>
				{props.children}
			</View>
		);
	};
export const ShadDialogTrigger = opener(() => DialogContext(), true);
export const ShadDialogClose = opener(() => DialogContext(), false);

function DialogCloseButton(props: {close: () => void; inSheet?: boolean}): JSX.Element {
	const store = useMainStore();
	return (
		<View
			style={props.inSheet ? {marginTop: safeArea().top} : undefined}
			class='absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring'
			role='button'
			focusable
			accessibilityLabel={store.getTranslation('common.close')}
			onPress={props.close}
		>
			<X class='size-4' />
		</View>
	);
}

export function ShadDialogContent(props: Props): JSX.Element {
	const dialog = DialogContext();
	const classes = () => raw('m-auto border-border bg-background grid w-full gap-4 rounded-lg border p-6 shadow-lg sm:max-w-lg', props.class);
	// A dialog with a height of its own scrolls a part of its content. Any other may be higher than a phone, or than what the keyboard leaves.
	const scrolls = untracked(() => /overflow-(y-)?auto/.test(classes()) || !/(^|\s)(max-h-|h-|overflow-hidden)/.test(classes()));
	const percent = () => Number(/(?:^|\s)(?:max-)?h-\[(\d+)d?vh\]/.exec(classes())?.[1] ?? 100);
	const guarded = (name: string) => {
		let open = false;
		props[name]?.({preventDefault: () => (open = true), stopPropagation() {}, target: {}, detail: {originalEvent: {target: {}}}});
		return !open;
	};
	const close = () => dialog?.set(false);
	return (
		<Dialog
			open={dialog?.open() ?? false}
			animation='fade'
			closeOnEscape={!props.onEscapeKeyDown}
			closeOnBackdropPress={!props.onInteractOutside && !props.onPointerDownOutside}
			onOpenChange={({open}) => dialog?.set(open)}
			onCancel={() => {
				if ((props.onEscapeKeyDown || props.onInteractOutside) && guarded('onEscapeKeyDown') && guarded('onInteractOutside')) close();
			}}
			backdropClass='bg-black/80'
			class={cn(scrolls ? scrollClasses(classes())[0] : classes(), 'relative shrink')}
			style={{
				width: windowSize().width - 32,
				maxHeight: Math.min((screenHeight() * percent()) / 100, screenHeight() - 32),
				translate: [0, (safeArea().top - bottomInset()) / 2],
			}}
			testID={props.testID}
		>
			<If when={dialog?.open()}>
				<TriggerContext.Provider value={null}>
					<If when={scrolls} else={<>{props.children}</>}>
						<Scroll keyboardShouldPersistTaps='handled' class='shrink' contentClass={cn('w-full', scrollClasses(classes())[1])}>
							{props.children}
						</Scroll>
					</If>
				</TriggerContext.Provider>
				<If when={!props.hideClose}>
					<DialogCloseButton close={close} />
				</If>
			</If>
		</Dialog>
	);
}
export const ShadDialogScrollContent = ShadDialogContent;
export const ShadDialogHeader = box('flex flex-col gap-2 text-center sm:text-left');
export const ShadDialogFooter = box('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end');
export const ShadDialogTitle = box('block text-lg leading-none font-semibold', undefined, 'header');
export const ShadDialogDescription = box('block text-muted-foreground text-sm');

export const ShadSheet = ShadDialog;
export const ShadSheetTrigger = ShadDialogTrigger;
export const ShadSheetClose = ShadDialogClose;
export const ShadSheetHeader = box('flex flex-col gap-1.5 p-4');
export const ShadSheetTitle = box('block text-foreground font-semibold', undefined, 'header');
export const ShadSheetDescription = box('block text-muted-foreground text-sm');
export function ShadSheetContent(props: Props): JSX.Element {
	const dialog = DialogContext();
	return (
		<Sheet
			side={props.side ?? 'right'}
			autoFocus={!props.onOpenAutoFocus}
			open={dialog?.open() ?? false}
			onOpenChange={({open}) => dialog?.set(open)}
			backdropClass='bg-black/80'
			popupClass={cn('border-border bg-background flex h-full w-3/4 flex-col gap-4 border-l shadow-lg sm:max-w-sm', props.class)}
			popupStyle={barsPadding()}
		>
			<TriggerContext.Provider value={null}>
				<View class='flex min-h-0 flex-1 flex-col' testID={props.testID}>
					{props.children}
				</View>
			</TriggerContext.Provider>
			<DialogCloseButton inSheet close={() => dialog?.set(false)} />
		</Sheet>
	);
}

// Tabs and collapsibles

interface TabsState {
	value: () => any;
	choose: (value: any) => void;
}
const TabsContext = context<TabsState | null>(null);
export function ShadTabs(props: Props): JSX.Element {
	const model = useModel(props, 'modelValue', {default: untracked(() => props.defaultValue)});
	return (
		<View class={cn('border-border flex flex-col gap-2', props.class)} testID={props.testID}>
			<TabsContext.Provider value={{value: () => model.value, choose: value => (model.value = value)}}>{props.children}</TabsContext.Provider>
		</View>
	);
}
export function ShadTabsList(props: Props): JSX.Element {
	if (!/(^|\s)(\S+:)?(grid|w-full|flex-wrap|flex-col|h-auto|w-\S+)/.test(untracked(() => cn(props.class)))) {
		return (
			<Scroll
				horizontal
				role='tablist'
				accessibilityLabel={props.accessibilityLabel}
				class={cn('border-border bg-muted text-muted-foreground h-9 w-fit max-w-full rounded-lg', props.class)}
				contentClass='flex flex-row h-9 items-center p-[3px]'
			>
				{props.children}
			</Scroll>
		);
	}
	return (
		<View
			role='tablist'
			accessibilityLabel={props.accessibilityLabel}
			class={cn(
				'border-border bg-muted text-muted-foreground inline-flex flex-row h-9 w-fit max-w-full items-center justify-start rounded-lg p-[3px]',
				props.class
			)}
		>
			{props.children}
		</View>
	);
}
export function ShadTabsTrigger(props: Props): JSX.Element {
	const tabs = TabsContext();
	const active = () => tabs?.value() === props.value;
	return (
		<View
			role='tab'
			testID={props.testID}
			focusable={!props.disabled}
			disabled={!!props.disabled}
			accessibilityState={{selected: active()}}
			class={cn(
				'text-foreground dark:text-muted-foreground inline-flex flex-row h-[29px] flex-1 min-w-auto items-center justify-center gap-1.5 rounded-md border border-transparent px-2 py-1 text-sm font-medium whitespace-nowrap transition-[color,box-shadow] outline-none focus-visible:ring-[3px] focus-visible:border-ring focus-visible:ring-ring/50 disabled:opacity-50',
				active() ? 'bg-background dark:text-foreground dark:border-input dark:bg-input/30 shadow-sm' : '',
				props.class
			)}
			onPress={() => tabs?.choose(props.value)}
		>
			<Inside>{props.children}</Inside>
		</View>
	);
}
export function ShadTabsContent(props: Props): JSX.Element {
	const tabs = TabsContext();
	return (
		<If when={tabs?.value() === props.value}>
			<View role='tabpanel' testID={props.testID} class={cn('border-border flex-1', /(^|\s)(flex|grid)(\s|$)/.test(cn(props.class)) ? '' : 'block', props.class)}>
				{props.children}
			</View>
		</If>
	);
}

const CollapsibleContext = context<Popup | null>(null);
export function ShadCollapsible(props: Props): JSX.Element {
	const state = usePopup(props);
	return (
		<View class={cn('border-border', props.class)} testID={props.testID}>
			<CollapsibleContext.Provider value={state}>
				{renderSlot(props.children, {
					get open() {
						return state.open();
					},
				})}
			</CollapsibleContext.Provider>
		</View>
	);
}
export function ShadCollapsibleTrigger(props: Props): JSX.Element {
	const state = CollapsibleContext();
	const outer = useTrigger();
	const press = () => state?.set(!state.open());
	if (untracked(() => props.asChild !== undefined && props.asChild !== false))
		return <TriggerContext.Provider value={{...outer, press}}>{props.children}</TriggerContext.Provider>;
	return (
		<View class={cn('border-border', props.class)} role='button' focusable testID={props.testID} accessibilityState={{expanded: state?.open()}} onPress={press}>
			{props.children}
		</View>
	);
}
export function ShadCollapsibleContent(props: Props): JSX.Element {
	const state = CollapsibleContext();
	return (
		<If when={state?.open()}>
			<View class={cn('border-border', props.class)}>{props.children}</View>
		</If>
	);
}

// Pagination

export const ShadPagination = box('mx-auto flex w-full justify-center', 'nav');
export const ShadPaginationContent = box('flex flex-row items-center gap-1', 'ul');
export function ShadPaginationPrevious(props: Props): JSX.Element {
	const store = useMainStore();
	return (
		<ShadButton {...props} variant='ghost' class={cn('gap-1 px-2.5 sm:pr-2.5', props.class)}>
			<ChevronLeft />
			<Text class='hidden sm:flex'>{store.getTranslation('common.previous')}</Text>
		</ShadButton>
	);
}
export function ShadPaginationNext(props: Props): JSX.Element {
	const store = useMainStore();
	return (
		<ShadButton {...props} variant='ghost' class={cn('gap-1 px-2.5 sm:pr-2.5', props.class)}>
			<Text class='hidden sm:flex'>{store.getTranslation('common.next')}</Text>
			<ChevronRight />
		</ShadButton>
	);
}

// Sidebar

interface SidebarState {
	state: {value: 'expanded' | 'collapsed'};
	open: () => boolean;
	isMobile: {value: boolean};
	openMobile: Signal<boolean>;
	setOpenMobile: (open: boolean) => void;
	toggleSidebar: () => void;
}
const SidebarContext = context<SidebarState | null>(null);
export const useSidebar = () => SidebarContext()!;

const SIDEBAR_COOKIE = 'sidebar_state';
const iconSidebar = signal(false);
/** Classes with the `group-data-[collapsible=icon]:` ones applied while the sidebar shows icons only, and left out otherwise. */
export const iconic = (classes: string) =>
	cn(iconSidebar() ? classes.replace(/group-data-\[collapsible=icon\]:/g, '') : classes.replace(/group-data-\[collapsible=icon\]:\S+/g, ''));

export function ShadSidebarProvider(props: Props): JSX.Element {
	const isMobile = useMediaQuery('(width < 48rem)');
	const openMobile = signal(false);
	const open = signal(!document.cookie.includes(`${SIDEBAR_COOKIE}=false`));
	const toggleSidebar = () => {
		if (isMobile.value) return openMobile.set(!openMobile());
		open.set(!open());
		document.cookie = `${SIDEBAR_COOKIE}=${open()}; path=/; max-age=${60 * 60 * 24 * 7}`;
	};
	effect(() => iconSidebar.set(!open() && !isMobile.value));
	const onKey = (event: any) => {
		if (event.key !== 'b' || !(event.metaKey || event.ctrlKey)) return;
		event.preventDefault();
		toggleSidebar();
	};
	window.addEventListener('keydown', onKey);
	cleanup(() => window.removeEventListener('keydown', onKey));
	return (
		<View class={cn('border-border flex w-full', props.class)} style={props.style}>
			<SidebarContext.Provider
				value={{
					open,
					isMobile,
					openMobile,
					setOpenMobile: openMobile.set,
					toggleSidebar,
					state: {
						get value() {
							return open() ? ('expanded' as const) : ('collapsed' as const);
						},
					},
				}}
			>
				{props.children}
			</SidebarContext.Provider>
		</View>
	);
}
export function ShadSidebar(props: Props): JSX.Element {
	const sidebar = useSidebar();
	return (
		<If
			when={props.collapsible !== 'none' && sidebar.isMobile.value}
			else={
				<View
					class={iconic(
						cn(
							'border-border bg-sidebar text-sidebar-foreground flex h-full w-[16rem] shrink-0 flex-col overflow-hidden transition-[width] duration-200 ease-linear',
							props.class,
							'group-data-[collapsible=icon]:w-[3rem]'
						)
					)}
					testID={props.testID}
				>
					{props.children}
				</View>
			}
		>
			<Sheet
				side='left'
				open={sidebar.openMobile()}
				onOpenChange={({open}) => sidebar.openMobile.set(open)}
				backdropClass='bg-black/80'
				popupClass='border-border bg-sidebar text-sidebar-foreground flex h-full w-[18rem] flex-col border-r shadow-lg'
				popupStyle={barsPadding()}
			>
				{props.children}
			</Sheet>
		</If>
	);
}
export const ShadSidebarHeader = box('flex flex-col gap-2 p-2');
export const ShadSidebarFooter = box('flex flex-col gap-2 p-2');
export const ShadSidebarInset = box('bg-background relative flex w-full flex-1 flex-col shrink min-w-0', 'main');
export const ShadSidebarContent = box('flex min-h-0 flex-1 flex-col gap-2 overflow-hidden');
export function ShadSidebarTrigger(props: Props): JSX.Element {
	const sidebar = useSidebar();
	const store = useMainStore();
	return (
		<ShadButton
			accessibilityLabel={store.getTranslation('chat.shortcuts.toggle_sidebar')}
			data-sidebar='trigger'
			{...props}
			variant='ghost'
			size='icon'
			class={cn('h-7 w-7', props.class)}
			onClick={sidebar.toggleSidebar}
		>
			<PanelLeft />
		</ShadButton>
	);
}
export function ShadSidebarMenuButton(props: Props): JSX.Element {
	const trigger = useTrigger();
	const size = () => (props.size === 'sm' ? 'h-7 text-xs' : props.size === 'lg' ? 'h-12 text-sm' : 'h-8 text-sm');
	const classes = () =>
		cn(
			'border-border flex w-full flex-row items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground active:bg-sidebar-accent active:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring',
			size(),
			props.isActive ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground' : '',
			props.class,
			iconSidebar() ? cn('size-8 md:size-8', props.size === 'lg' ? 'p-0' : 'p-2') : ''
		);
	const tooltip = () => trigger?.tooltip?.() ?? (iconSidebar() ? props.tooltip : undefined);
	if (untracked(() => props.asChild !== undefined && props.asChild !== false))
		return <TriggerContext.Provider value={{...trigger, class: classes, tooltip}}>{props.children}</TriggerContext.Provider>;
	return (
		<View
			{...hostProps(props)}
			tooltip={tooltip()}
			role='button'
			focusable
			class={classes()}
			onPress={event => {
				props.onClick?.(domEvent(event));
				trigger?.press?.();
			}}
		>
			<Inside>{props.children}</Inside>
		</View>
	);
}
