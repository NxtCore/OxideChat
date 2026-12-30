import {attributes} from '../../../lib/page-parts';
import {View, Text} from 'nsh';
import {useEmit, each, unref} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlButton} from '../../../ui/html';
import {useMainStore} from '../../../stores';
import {isSoleThought, stepTestId, type ActivityProps} from '../../../utils/chatActivity';
import ActivityDetail from './ActivityDetail';
import ActivityStepIcon from './ActivityStepIcon';
import ActivityToggle from './ActivityToggle';
import {ref, computed, watch} from '../../../lib/vue';
import {useExpandedSteps} from '../../../composables/useExpandedSteps';
import type {ComponentProps} from '../../../lib/vue';

export default function ChatActivityLog(props: ActivityProps & ComponentProps) {
	const LIVE_ROWS = 4;

	const emit = useEmit(props);
	const store = useMainStore();
	const open = ref(false);
	const {expanded, toggle} = useExpandedSteps();

	const soleThought = computed(() => isSoleThought(props.steps));
	watch(
		() => props.live && soleThought.value,
		thinking => (open.value = thinking),
		{immediate: true}
	);
	watch(
		() => {
			const last = props.steps.at(-1);
			return !soleThought.value && last?.kind === 'thought' && last.state === 'running' ? last.key : null;
		},
		(current, previous) => {
			if (previous) expanded.value.delete(previous);
			if (current) expanded.value.add(current);
		},
		{immediate: true}
	);
	const rows = computed(() => (open.value ? props.steps : props.live && !soleThought.value ? props.steps.slice(-LIVE_ROWS) : []));
	const hidden = computed(() => props.steps.length - rows.value.length);

	return (
		<View class='shrink min-w-auto block w-full'>
			<ActivityToggle
				class={cx(
					'flex w-full items-center gap-2 rounded-md py-1 text-left text-sm text-muted-foreground transition-colors hover:text-foreground focus-ring-visible'
				)}
				open={open.value}
				title={props.title}
				live={props.live}
				elapsed={props.elapsed}
				failed={props.failed}
				steps={props.steps}
				onToggle={() => {
					open.value = !open.value;
				}}
			>
				<View class='block h-px flex-1 bg-border/40' accessibilityElementsHidden />
			</ActivityToggle>
			<If when={rows.value.length}>
				<View class='block mt-1 -ml-1.5' testID='reasoning-content' web={{element: 'ul'}}>
					<If when={props.live && !open.value && hidden.value > 0}>
						<View class='block' web={{element: 'li'}}>
							<Text>
								<HtmlButton
									class={cx('h-7 rounded-md px-1.5 text-[13px] text-muted-foreground/80 hover:text-foreground focus-ring-visible')}
									type='button'
									onClick={() => {
										open.value = true;
									}}
								>
									<Text>{store.getTranslation('chat.activity.show_earlier', {count: String(hidden.value)})}</Text>
								</HtmlButton>
							</Text>
						</View>
					</If>
					<Each of={each(rows.value)} key={step => step.key}>
						{step => (
							<View class='block' testID={stepTestId(step())} {...attributes({'data-status': step().state})} web={{element: 'li'}}>
								<If
									when={step().kind === 'note' || (soleThought.value && open.value)}
									else={
										<>
											<HtmlButton
												class={cx(
													'flex h-7 w-full items-center gap-2.5 rounded-md px-1.5 text-left text-[13px] transition-colors hover:bg-muted/60 focus-ring-visible'
												)}
												type='button'
												onClick={() => {
													toggle(step().key);
												}}
												accessibilityState={{expanded: unref(expanded).has(step().key)}}
											>
												<ActivityStepIcon
													class={cx('shrink-0', step().state === 'failed' ? 'text-destructive' : 'text-muted-foreground')}
													step={step()}
												/>
												<Text class={cx('min-w-auto shrink-0', step().state === 'running' ? 'activity-shimmer' : 'text-foreground/90')}>
													{step().title}
												</Text>
												<Text class='min-w-0 flex-1 truncate text-muted-foreground'>{unref(expanded).has(step().key) ? '' : step().detail}</Text>
												<If when={step().status}>
													<Text
														class={cx(
															'min-w-auto shrink-0 tabular-nums',
															step().state === 'failed' ? 'text-destructive' : 'text-muted-foreground'
														)}
													>
														{step().status}
													</Text>
												</If>
											</HtmlButton>
											<If when={unref(expanded).has(step().key)}>
												<View class='block activity-reveal pb-3 pl-[30px] pr-1.5 pt-1.5'>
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
									<View class='block px-1.5 py-1.5'>
										<ActivityDetail
											step={step()}
											onContentClick={($event: any) => {
												emit('content-click', $event);
											}}
										/>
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
