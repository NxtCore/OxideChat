import {attributes} from '../../../lib/page-parts';
import {View, Text} from 'nsh';
import {useEmit, each, unref} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {Svg, HtmlButton, svgClass} from '../../../ui/html';
import {useMainStore} from '../../../stores';
import {isSoleThought, stepTestId, type ActivityProps, type ActivityStep} from '../../../utils/chatActivity';
import ActivityDetail from './ActivityDetail';
import ActivityStepIcon from './ActivityStepIcon';
import ActivityToggle from './ActivityToggle';
import {useExpandedSteps} from '../../../composables/useExpandedSteps';
import {ref, computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function ChatActivityThread(props: ActivityProps & ComponentProps) {
	const emit = useEmit(props);
	const store = useMainStore();
	const {expanded, toggle} = useExpandedSteps();

	const folded = ref<boolean | null>(null);
	const open = computed(() => !(folded.value ?? (!props.live && isSoleThought(props.steps))));

	function isOpen(step: ActivityStep): boolean {
		return expanded.value.has(step.key) !== (step.kind === 'thought' && (step.state === 'running' || isSoleThought(props.steps)));
	}

	return (
		<View class='shrink min-w-auto block w-full'>
			<ActivityToggle
				class={cx(
					'flex min-h-6 items-center gap-2 rounded-md text-left text-sm text-muted-foreground transition-colors hover:text-foreground focus-ring-visible'
				)}
				open={open.value}
				title={props.title}
				live={props.live}
				elapsed={props.elapsed}
				failed={props.failed}
				steps={props.steps}
				onToggle={() => {
					folded.value = open.value;
				}}
			/>
			<If when={open.value && props.steps.length}>
				<View class='block mt-3 w-full space-y-3 pb-1' testID='reasoning-content' web={{element: 'ol'}}>
					<Each of={each(props.steps)} key={(step, index) => step.key}>
						{(step, index) => (
							<View
								class={cx('block relative', step().kind === 'agent' ? 'pl-2' : '')}
								testID={stepTestId(step())}
								{...attributes({'data-status': step().state})}
								web={{element: 'li'}}
							>
								<If when={index() < props.steps.length - 1 || step().kind !== 'agent'}>
									<View
										class={cx('block absolute -left-8 -top-3 w-px bg-border/50 z-[1]', index() < props.steps.length - 1 ? 'bottom-0' : 'h-4')}
										accessibilityElementsHidden
									/>
								</If>
								<If
									when={step().kind === 'agent'}
									else={
										<>
											<View
												class={cx(
													'absolute -left-[42px] top-0.5 grid h-5 w-5 place-items-center rounded-full bg-background',
													step().state === 'failed' ? 'text-destructive' : step().state === 'running' ? 'text-primary' : 'text-muted-foreground'
												)}
											>
												<If
													when={step().kind === 'tool'}
													else={
														<View
															class={cx(
																'shrink block h-1.5 w-1.5 rounded-full bg-current',
																step().state === 'running' ? 'animate-pulse' : ''
															)}
														/>
													}
												>
													<ActivityStepIcon step={step()} />
												</If>
											</View>
											<If
												when={step().kind === 'note'}
												else={
													<>
														<HtmlButton
															class={cx('flex min-h-6 w-full items-baseline gap-2 rounded-md text-left text-sm focus-ring-visible')}
															type='button'
															onClick={() => {
																toggle(step().key);
															}}
															accessibilityState={{expanded: isOpen(step())}}
														>
															<If
																when={step().kind === 'thought'}
																else={
																	<>
																		<Text
																			class={cx(
																				'min-w-auto shrink-0',
																				step().state === 'running' ? 'activity-shimmer' : 'text-foreground'
																			)}
																		>
																			{step().title}
																		</Text>
																		<Text class='min-w-0 flex-1 truncate text-muted-foreground transition-colors hover:text-foreground'>
																			{unref(expanded).has(step().key) ? '' : step().detail}
																		</Text>
																	</>
																}
															>
																<Text
																	class={cx('min-w-0 flex-1 text-muted-foreground transition-colors hover:text-foreground', [
																		step().state === 'running' ? 'activity-shimmer' : '',
																		isOpen(step()) ? '' : 'line-clamp-2',
																	])}
																>
																	{isOpen(step()) ? step().title : step().detail}
																</Text>
															</If>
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
														</HtmlButton>
														<If when={isOpen(step())}>
															<View class='block activity-reveal pb-2 pt-1.5'>
																<ActivityDetail
																	step={step()}
																	onContentClick={($event: any) => {
																		emit('content-click', $event);
																	}}
																/>
															</View>
														</If>
													</>
												}
											>
												<ActivityDetail
													step={step()}
													onContentClick={($event: any) => {
														emit('content-click', $event);
													}}
												/>
											</If>
										</>
									}
								>
									<Svg
										class='absolute -left-8 -top-3 h-9 w-10 overflow-visible text-border/60'
										accessibilityElementsHidden
										markup={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 36" fill="none"><path d="M0 0 V8 Q0 26 18 26 H38" stroke="currentColor" stroke-dasharray="${step().state === 'running' ? '3 4' : undefined}"${svgClass(step().state === 'running' ? 'activity-dash text-primary' : '')}></path></svg>`}
									/>
									<View class='block overflow-hidden rounded-xl bg-muted/50'>
										<HtmlButton
											class={cx(
												'flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted focus-ring-visible'
											)}
											type='button'
											onClick={() => {
												toggle(step().key);
											}}
											accessibilityState={{expanded: unref(expanded).has(step().key)}}
										>
											<ActivityStepIcon class='shrink-0' step={step()} size='h-4 w-4' />
											<Text class='min-w-auto shrink-0 font-medium'>{step().title}</Text>
											<Text class='min-w-0 flex-1 truncate text-muted-foreground'>{unref(expanded).has(step().key) ? '' : step().detail}</Text>
											<Text
												class={cx(
													'min-w-auto shrink-0 text-[13px] tabular-nums',
													step().state === 'failed'
														? 'text-destructive'
														: step().state === 'running'
															? 'activity-shimmer'
															: 'text-muted-foreground'
												)}
											>
												{step().status}
											</Text>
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
								</If>
							</View>
						)}
					</Each>
				</View>
			</If>
		</View>
	);
}
