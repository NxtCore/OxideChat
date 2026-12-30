import {attributes} from '../../../lib/page-parts';
import {document, native} from '../../../lib/browser';
import {View, Text, Scroll} from 'nsh';
import {useEmit, each, unref} from '../../../lib/vue';
import {dom} from '../../../lib/dom';
import {Teleport} from '../../../lib/teleport';
import {cx} from '../../../lib/utils';
import {HtmlButton} from '../../../ui/html';
import {ShadButton} from '../../../ui';
import {onKeyStroke} from '../../../lib/vueuse';
import {PanelRight, X} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {stepTestId, type ActivityProps, type ActivityStep} from '../../../utils/chatActivity';
import ActivityDetail from './ActivityDetail';
import ActivityStepIcon from './ActivityStepIcon';
import {useInspectedActivity} from '../../../composables/useChatStyle';
import {useExpandedSteps} from '../../../composables/useExpandedSteps';
import {computed, ref, nextTick} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function ChatActivityInspector(props: ActivityProps & ComponentProps) {
	const emit = useEmit(props);
	const store = useMainStore();
	const inspected = useInspectedActivity();
	const {expanded, toggle} = useExpandedSteps();
	const isInspected = computed(() => inspected.value === props.id);

	const toggleButton = ref<HTMLElement>();
	const heading = ref<HTMLElement>();

	async function open() {
		inspected.value = props.id;
		await nextTick();
		heading.value?.focus();
	}

	function close() {
		inspected.value = null;
		toggleButton.value?.focus();
	}

	onKeyStroke('Escape', () => {
		if (!isInspected.value) return;
		if (native || document.getElementById('chat-inspector')?.contains(document.activeElement)) close();
	});

	const stack = computed(() => {
		const seen = new Map<unknown, ActivityStep>();
		for (const step of props.steps) {
			const identity = step.agent?.model?.id ?? step.icon;
			if (step.kind !== 'note' && !seen.has(identity)) seen.set(identity, step);
		}
		return [...seen.values()].slice(0, 4);
	});

	return (
		<View class='shrink min-w-auto block'>
			<HtmlButton
				class={cx(
					'flex h-9 max-w-full items-center gap-2.5 rounded-full pl-1.5 pr-3 text-sm transition-colors focus-ring-visible',
					isInspected.value ? 'bg-accent text-accent-foreground' : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
				)}
				ref={(el: any) => {
					toggleButton.value = dom(el);
				}}
				type='button'
				aria-controls='chat-inspector'
				testID='reasoning-toggle'
				onClick={() => {
					isInspected.value ? close() : open();
				}}
				accessibilityState={{expanded: isInspected.value}}
			>
				<If when={stack.value.length} else={<View class='block ml-2 h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary' />}>
					<View class='min-w-auto flex shrink-0 -space-x-1.5'>
						<Each of={each(stack.value)} key={step => step.key}>
							{step => (
								<View
									class={cx(
										'shrink grid h-6 w-6 place-items-center rounded-full bg-background text-foreground ring-2',
										isInspected.value ? 'ring-accent' : 'ring-muted'
									)}
								>
									<ActivityStepIcon step={step()} size='h-3 w-3' />
								</View>
							)}
						</Each>
					</View>
				</If>
				<Text class={cx('shrink truncate', props.live ? 'activity-shimmer' : 'text-foreground')}>{props.title}</Text>
				<If
					when={props.live && props.elapsed}
					else={
						<If when={props.failed}>
							<Text class='min-w-auto shrink-0 text-destructive'>{store.getTranslation('chat.activity.failed', {count: String(props.failed)})}</Text>
						</If>
					}
				>
					<Text class='min-w-auto shrink-0 tabular-nums'>{props.elapsed}</Text>
				</If>
				<PanelRight class='h-3.5 w-3.5 shrink-0' accessibilityElementsHidden />
			</HtmlButton>
			<If when={isInspected.value}>
				<Teleport to='chat-inspector'>
					<View class='flex h-14 shrink-0 items-center gap-2 border-b border-border/30 pl-5 pr-3' web={{element: 'header'}}>
						<Text
							class='shrink min-w-auto font-medium outline-none'
							ref={(el: any) => {
								heading.value = dom(el);
							}}
							{...attributes({tabindex: -1})}
							role='header'
							accessibilityLevel={2}
						>
							{store.getTranslation('chat.activity.title')}
						</Text>
						<Text class={cx('flex-1 truncate text-sm text-muted-foreground', props.live ? 'activity-shimmer' : '')}>{props.title}</Text>
						<ShadButton class='h-8 w-8' variant='ghost' size='icon' accessibilityLabel={store.getTranslation('chat.activity.close')} onClick={close}>
							<X class='h-4 w-4' accessibilityElementsHidden />
						</ShadButton>
					</View>
					<Scroll keyboardShouldPersistTaps='handled' class='flex-1' contentClass='block px-5 py-5' testID='reasoning-content'>
						<View class='block space-y-5' web={{element: 'ol'}}>
							<Each of={each(props.steps)} key={step => step.key}>
								{step => (
									<View class='block text-sm' testID={stepTestId(step())} {...attributes({'data-status': step().state})} web={{element: 'li'}}>
										<If
											when={step().kind === 'thought' || step().kind === 'note'}
											else={
												<View class='block rounded-xl bg-muted/50'>
													<HtmlButton
														class={cx(
															'flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-muted focus-ring-visible'
														)}
														type='button'
														onClick={() => {
															toggle(step().key);
														}}
														accessibilityState={{expanded: unref(expanded).has(step().key)}}
													>
														<ActivityStepIcon
															class={cx('mt-0.5 shrink-0', step().state === 'failed' ? 'text-destructive' : '')}
															step={step()}
															size='h-4 w-4'
														/>
														<View class='block min-w-0 flex-1'>
															<View class='flex items-baseline gap-2'>
																<Text class={cx('min-w-auto flex-1 font-medium', step().state === 'running' ? 'activity-shimmer' : '')}>
																	{step().title}
																</Text>
																<If when={step().status}>
																	<Text
																		class={cx(
																			'min-w-auto shrink-0 text-[13px] tabular-nums',
																			step().state === 'failed' ? 'text-destructive' : 'text-muted-foreground'
																		)}
																	>
																		{step().status}
																	</Text>
																</If>
															</View>
															<Text>
																<If when={!unref(expanded).has(step().key)}>
																	<Text class='line-clamp-2 text-[13px] text-muted-foreground'>{step().detail}</Text>
																</If>
															</Text>
														</View>
													</HtmlButton>
													<If when={unref(expanded).has(step().key)}>
														<View class='block activity-reveal px-3 pb-3 pl-[38px]'>
															<ActivityDetail
																step={step()}
																onContentClick={($event: any) => {
																	emit('content-click', $event);
																}}
															/>
														</View>
													</If>
												</View>
											}
										>
											<ActivityDetail
												step={step()}
												onContentClick={($event: any) => {
													emit('content-click', $event);
												}}
											/>
										</If>
									</View>
								)}
							</Each>
						</View>
					</Scroll>
				</Teleport>
			</If>
		</View>
	);
}
