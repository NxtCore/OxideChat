import {View, Text, Scroll} from 'nsh';
import {useEmit, each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlDiv, Markup, HtmlButton, HtmlImg} from '../../../ui/html';
import {NuxtLink} from '../../../lib/nuxt';
import {useMainStore} from '../../../stores';
import {useChatStore} from '../../../stores/chatStore';
import {knowledgeSources, parseJson, toolImage, type ActivityStep} from '../../../utils/chatActivity';
import SourceLink from './SourceLink';
import {computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function ChatActivityDetail(props: {step: ActivityStep} & ComponentProps) {
	const emit = useEmit(props);
	const store = useMainStore();
	const chatStore = useChatStore();

	const input = computed<[string, string][]>(() => {
		const args = parseJson(props.step.tool?.input_args);
		if (!args || typeof args !== 'object')
			return props.step.tool?.input_args ? [[store.getTranslation('chat.tool_execution.arguments'), props.step.tool.input_args]] : [];
		return Object.entries(args).map(([name, value]) => [name, typeof value === 'string' ? value : JSON.stringify(value)]);
	});
	const sources = computed(() => (props.step.tool ? knowledgeSources(props.step.tool) : []));
	const image = computed(() => toolImage(props.step.tool?.output));
	const output = computed(() => {
		const raw = props.step.tool?.output;
		if (!raw) return '';
		const parsed = parseJson(raw);
		if (parsed === null) return raw;
		return typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2);
	});

	return (
		<If
			when={props.step.html || props.step.blocks}
			else={
				<If
					when={props.step.agent}
					else={
						<If when={props.step.tool}>
							<View class='shrink min-w-auto block space-y-3 text-[13px]'>
								<If when={input.value.length}>
									<View class='grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1'>
										<Each of={each(input.value)} key={entry => entry[0]}>
											{entry => (
												<>
													<Text class='shrink text-muted-foreground'>{entry()[0]}</Text>
													<Text class={cx('shrink break-words text-foreground')}>{entry()[1]}</Text>
												</>
											)}
										</Each>
									</View>
								</If>
								<If
									when={props.step.tool.error}
									else={
										<If
											when={sources.value.length}
											else={
												<If
													when={image.value}
													else={
														<If when={output.value}>
															<Scroll
																keyboardShouldPersistTaps='handled'
																class={cx(
																	'font-mono max-h-56 rounded-lg bg-muted/60 text-xs leading-relaxed text-foreground/90 whitespace-pre-wrap break-words'
																)}
																contentClass='block px-3 py-2'
															>
																<Text>{output.value}</Text>
															</Scroll>
														</If>
													}
												>
													<HtmlButton
														class={cx(
															'block w-fit max-w-full overflow-hidden rounded-lg transition-opacity hover:opacity-90 focus-ring-visible'
														)}
														type='button'
														data-preview-image
														onClick={($event: any) => {
															emit('content-click', $event);
														}}
													>
														<Text>
															<HtmlImg
																class='max-h-96 max-w-full object-contain'
																src={image.value}
																alt={store.getTranslation('chat.tool_execution.generated_image')}
															/>
														</Text>
													</HtmlButton>
												</If>
											}
										>
											<View class='block space-y-2' web={{element: 'ul'}}>
												<Each of={each(sources.value)} key={source => source.n}>
													{source => (
														<View class='block leading-relaxed' web={{element: 'li'}}>
															<SourceLink
																class={cx(
																	'font-medium text-foreground',
																	source().url ? 'underline decoration-border underline-offset-4 hover:decoration-foreground' : ''
																)}
																url={source().url}
															>
																<Text>
																	{source().title}
																	{source().section ? ` › ${source().section}` : ''}
																</Text>
															</SourceLink>
															<Text class='line-clamp-2 text-muted-foreground' web={{element: 'p'}}>
																{source().text}
															</Text>
														</View>
													)}
												</Each>
											</View>
										</If>
									}
								>
									<Text class={cx('whitespace-pre-wrap break-words text-destructive')} role='alert' web={{element: 'p'}}>
										{props.step.tool.error}
									</Text>
								</If>
							</View>
						</If>
					}
				>
					<View class='shrink min-w-auto block space-y-2.5 text-[13px] leading-relaxed'>
						<Text class='text-muted-foreground' web={{element: 'p'}}>
							{props.step.agent.task}
						</Text>
						<If
							when={props.step.agent.activity}
							else={
								<If when={props.step.agent.result}>
									<Scroll
										keyboardShouldPersistTaps='handled'
										class={cx('max-h-56 whitespace-pre-line break-words text-foreground')}
										contentClass='block'
										testID='subagent-card-result'
										web={{element: 'p'}}
									>
										<Text>{props.step.agent.result}</Text>
									</Scroll>
								</If>
							}
						>
							<Text class='text-foreground' testID='subagent-card-activity' web={{element: 'p'}}>
								{props.step.agent.activity}
							</Text>
						</If>
						<If when={props.step.tool?.error}>
							<Text class={cx('whitespace-pre-wrap text-destructive')} role='alert' web={{element: 'p'}}>
								{props.step.tool.error}
							</Text>
						</If>
						<If when={props.step.agent.id}>
							<View class='flex gap-4'>
								<NuxtLink
									class={cx(
										'rounded-sm font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground focus-ring-visible'
									)}
									to={`/chats/${props.step.agent.id}`}
									testID='activity-open-chat'
								>
									<Text>{store.getTranslation('chat.activity.open_chat')}</Text>
								</NuxtLink>
								<If when={props.step.state === 'running' && chatStore.activeChat}>
									<HtmlButton
										class={cx('shrink min-w-auto rounded-sm text-muted-foreground hover:text-destructive focus-ring-visible')}
										type='button'
										testID='subagent-card-cancel'
										onClick={() => {
											chatStore.cancelSubagent(chatStore.activeChat.id, props.step.agent.id);
										}}
									>
										<Text>{store.getTranslation('subagents.card.cancel')}</Text>
									</HtmlButton>
								</If>
							</View>
						</If>
					</View>
				</If>
			}
		>
			<HtmlDiv
				class={cx(
					'shrink min-w-auto prose prose-sm max-w-none dark:prose-invert chat-prose [&>div:first-child>:first-child]:mt-0! [&>div:last-child>:last-child]:mb-0!',
					props.step.kind === 'thought' ? 'activity-thought' : ''
				)}
				testID='activity-prose'
				onClick={($event: any) => {
					emit('content-click', $event);
				}}
			>
				<If when={props.step.blocks} else={<Markup html={props.step.html} />}>
					<Each of={each(props.step.blocks)} key={block => block.key}>
						{block => <Markup html={block().html} />}
					</Each>
				</If>
			</HtmlDiv>
		</If>
	);
}
