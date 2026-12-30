import {View} from 'nsh';
import type {RenderedMarkdownBlock} from '../../../composables/useMarkdown';
import {realPage} from '../../../lib/page-parts';
import {raw} from '../../../lib/utils';
import {Markup} from '../../../ui/html';

export default function ActivityProse(props: {thought: boolean; html?: string; blocks?: RenderedMarkdownBlock[]; onClick: (event: MouseEvent) => void}) {
	const prose = () => raw('prose prose-sm max-w-none dark:prose-invert chat-prose', props.thought && 'activity-thought');
	const blockClass = () => (realPage ? '' : prose());
	return (
		<View
			testID='activity-prose'
			class={
				realPage ? raw('shrink min-w-auto [&>div:first-child>:first-child]:mt-0! [&>div:last-child>:last-child]:mb-0!', prose()) : 'shrink min-w-0 flex-col gap-2'
			}
		>
			<If when={props.blocks?.length} else={<Markup class={blockClass()} html={props.html} onClick={props.onClick} />}>
				<Each of={props.blocks ?? []} key={block => block.key}>
					{block => <Markup class={blockClass()} html={block().html} onClick={props.onClick} />}
				</Each>
			</If>
		</View>
	);
}
