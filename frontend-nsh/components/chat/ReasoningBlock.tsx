import {View, Text} from 'nsh';
import {useEmit, useModel, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton, HtmlDiv, Markup} from '../../ui/html';
import {ChevronRight} from '../../lib/icons';
import {useMainStore} from '../../stores';
import type {RenderedMarkdownBlock} from '../../composables/useMarkdown';
import type {ComponentProps} from '../../lib/vue';

export default function ChatReasoningBlock(props: {html?: string; blocks?: RenderedMarkdownBlock[]} & ComponentProps) {
	const emit = useEmit(props);
	const open = useModel<boolean>(props, 'open', {default: false});
	const store = useMainStore();

	return (
		<View class={cx('shrink min-w-auto flex w-full max-w-3xl flex-col gap-2', props.class)} testID='reasoning-block'>
			<HtmlButton
				class={cx(
					'shrink flex w-fit items-center gap-2 rounded-md py-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-ring-visible'
				)}
				type='button'
				testID='reasoning-toggle'
				onClick={() => {
					open.value = !open.value;
				}}
				accessibilityState={{expanded: open.value}}
			>
				<Text class='shrink min-w-auto'>{store.getTranslation('chat.activity.thought')}</Text>
				<ChevronRight class={cx('h-3.5 w-3.5 transition-transform duration-200', open.value ? 'rotate-90' : '')} accessibilityElementsHidden />
			</HtmlButton>
			<If when={open.value}>
				<View class='shrink block activity-thought' testID='reasoning-content'>
					<If
						when={props.blocks && props.blocks.length > 0}
						else={
							<Markup
								class='prose prose-sm dark:prose-invert chat-prose max-w-none'
								html={props.html}
								onClick={($event: any) => {
									emit('code-click', $event);
								}}
							/>
						}
					>
						<HtmlDiv
							class='prose prose-sm dark:prose-invert chat-prose max-w-none'
							onClick={($event: any) => {
								emit('code-click', $event);
							}}
						>
							<Each of={each(props.blocks)} key={block => block.key}>
								{block => <Markup html={block().html} />}
							</Each>
						</HtmlDiv>
					</If>
				</View>
			</If>
		</View>
	);
}
