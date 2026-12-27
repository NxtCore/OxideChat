import {View, Text} from 'nsh';
import {each} from '../../../../lib/vue';
import {cx} from '../../../../lib/utils';
import {asEnum, asString, resolveProps, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiTimeline(props: {node: UiElementNode; path: string} & ComponentProps) {
	const TONES = ['default', 'info', 'success', 'warning', 'danger'] as const;

	const DOT_CLASSES = {
		default: 'bg-muted-foreground',
		info: 'bg-primary',
		success: 'bg-success',
		warning: 'bg-warning',
		danger: 'bg-destructive',
	} as const;

	const NUMBER_CLASSES = {
		default: 'border-border bg-muted text-muted-foreground',
		info: 'border-primary/40 bg-primary/10 text-primary',
		success: 'border-success/40 bg-success/10 text-success',
		warning: 'border-warning/40 bg-warning/10 text-warning',
		danger: 'border-destructive/40 bg-destructive/10 text-destructive',
	} as const;

	const {host, str, bool} = useInteractiveUiNode(() => props.node);

	const steps = computed(() =>
		props.node.children
			.filter((c): c is UiElementNode => c.kind === 'element' && c.tag === 'Step')
			.map(step => {
				const sp = resolveProps(step.props, host.state.value);
				return {
					title: asString(sp.title),
					description: asString(sp.description),
					badge: asString(sp.badge),
					tone: asEnum(sp.tone, TONES, 'default'),
					node: step,
				};
			})
	);

	return (
		<View class='shrink min-w-auto block space-y-3' testID='interactive-timeline'>
			<If when={str('title')}>
				<View class='flex items-center gap-3'>
					<Text class={cx('min-w-auto shrink-0 font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground')}>{str('title')}</Text>
					<View class='min-w-auto block h-px flex-1 bg-border' />
				</View>
			</If>
			<View class='block relative' web={{element: 'ol'}}>
				<Each of={each(steps.value)} key={(step, idx) => `${props.path}-step-${idx}`}>
					{(step, idx) => (
						<View class='flex gap-3' testID='interactive-timeline-step' web={{element: 'li'}}>
							<View class='shrink min-w-auto flex flex-col items-center'>
								<If
									when={bool('numbered')}
									else={<View class={cx('block mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ring-4 ring-background', DOT_CLASSES[step().tone])} />}
								>
									<View
										class={cx(
											'border-border flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums',
											NUMBER_CLASSES[step().tone]
										)}
									>
										<Text class='shrink min-w-auto'>{idx() + 1}</Text>
									</View>
								</If>
								<If when={idx() < steps.value.length - 1}>
									<View class='block mt-1.5 w-px flex-1 bg-border' />
								</If>
							</View>
							<View class={cx('block min-w-0 flex-1', idx() < steps.value.length - 1 ? 'pb-5' : '')}>
								<If when={step().title || step().badge}>
									<View class='flex flex-wrap items-center gap-2'>
										<If when={step().title}>
											<Text class='shrink min-w-auto text-sm font-semibold text-foreground' web={{element: 'p'}}>
												{step().title}
											</Text>
										</If>
										<If when={step().badge}>
											<Text class='shrink min-w-auto rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-medium text-muted-foreground'>
												{step().badge}
											</Text>
										</If>
									</View>
								</If>
								<If when={step().description}>
									<Text class='mt-0.5 text-xs leading-relaxed text-muted-foreground' web={{element: 'p'}}>
										{step().description}
									</Text>
								</If>
								<If when={step().node.children.length > 0}>
									<View class='block mt-2.5 space-y-2.5'>
										<InteractiveUiChildren nodes={step().node.children} path={`${props.path}-step-${idx()}`} />
									</View>
								</If>
							</View>
						</View>
					)}
				</Each>
			</View>
		</View>
	);
}
