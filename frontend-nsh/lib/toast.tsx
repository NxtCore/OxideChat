// vue-sonner's toast() and <Toaster>, with its measures and timing.
import {Overlay, safeArea, signal, Text, View} from 'nsh';
import type {JSX} from 'nsh';
import {CheckCircle2, Info, Loader2, OctagonX, TriangleAlert} from './icons';
import {attributes} from './page-parts';
import {cx} from './utils';

type Type = 'default' | 'success' | 'info' | 'warning' | 'error' | 'loading';
interface Options {
	id?: string | number;
	type?: Type;
	description?: string;
	duration?: number;
	action?: {label: string; onClick: (event?: any) => void};
	cancel?: {label: string; onClick?: (event?: any) => void};
	onDismiss?: () => void;
}
interface Toast extends Options {
	key: string | number;
	title: string;
	leaving: boolean;
}

const list = signal<Toast[]>([]);
const timers = new Map<string | number, ReturnType<typeof setTimeout>>();
let next = 1;

function dismiss(id?: string | number) {
	if (id === undefined) return void list().forEach(item => dismiss(item.key));
	clearTimeout(timers.get(id));
	timers.delete(id);
	list.update(items => items.map(item => (item.key === id ? {...item, leaving: true} : item)));
	setTimeout(() => list.update(items => items.filter(item => item.key !== id)), 200);
}

function show(title: string, options: Options = {}): string | number {
	const key = options.id ?? next++;
	const item: Toast = {...options, key, title, leaving: false};
	list.update(items => (items.some(other => other.key === key) ? items.map(other => (other.key === key ? item : other)) : [item, ...items]));
	clearTimeout(timers.get(key));
	const duration = options.duration ?? (options.type === 'loading' ? Infinity : 4000);
	if (Number.isFinite(duration))
		timers.set(
			key,
			setTimeout(() => dismiss(key), duration)
		);
	return key;
}

const typed =
	(type: Type) =>
	(title: string, options: Options = {}) =>
		show(title, {...options, type});

export const toast = Object.assign(show, {
	success: typed('success'),
	info: typed('info'),
	warning: typed('warning'),
	error: typed('error'),
	loading: typed('loading'),
	message: typed('default'),
	dismiss,
});

const ICONS: Record<string, any> = {success: CheckCircle2, info: Info, warning: TriangleAlert, error: OctagonX};

export function ShadToaster(props: {position?: string; visibleToasts?: number; toastOptions?: any; class?: string}): JSX.Element {
	return (
		<If when={list().length}>
			<Overlay class='left-0 right-0 items-center gap-3.5' style={{pointerEvents: 'box-none', top: 24 + safeArea().top}}>
				<Each of={list().slice(0, props.visibleToasts ?? 3)} key={item => item.key}>
					{item => {
						const Icon = ICONS[item().type ?? ''];
						return (
							<View
								role='status'
								accessibilityLiveRegion='polite'
								testID='toast'
								{...attributes({'data-sonner-toast': ''})}
								class={cx(
									'flex flex-row w-[356px] max-w-full items-center gap-1.5 rounded-lg border border-border bg-popover p-4 text-[13px] text-secondary-foreground transition-all duration-300 shadow-[0_4px_12px_rgba(0,0,0,0.1)]',
									item().leaving ? 'opacity-0 -translate-y-4' : '',
									String(props.toastOptions?.class ?? '').replace(/\bbg-\S+/g, '')
								)}
							>
								<If when={item().type === 'loading' || Icon}>
									<View class='-ml-[3px] mr-1 size-4 shrink-0'>
										{item().type === 'loading' ? <Loader2 class='size-4 animate-spin' /> : Icon ? <Icon class='size-4' /> : null}
									</View>
								</If>
								<View class='flex-1 gap-0.5'>
									<Text class='font-medium leading-normal'>{item().title}</Text>
									<If when={item().description}>
										<Text class={cx('font-normal leading-[1.4]', String(props.toastOptions?.descriptionClass ?? '').replace(/!/g, ''))}>
											{item().description}
										</Text>
									</If>
								</View>
								<If when={item().action}>
									<View
										role='button'
										focusable
										class='ml-auto h-6 shrink-0 flex-row items-center rounded-[4px] bg-secondary-foreground px-2'
										onPress={() => {
											item().action?.onClick();
											dismiss(item().key);
										}}
									>
										<Text class='text-xs font-medium text-popover'>{item().action?.label}</Text>
									</View>
								</If>
							</View>
						);
					}}
				</Each>
			</Overlay>
		</If>
	);
}
