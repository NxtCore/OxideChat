import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {useMainStore} from '../../../stores';
import type {ChatMessageToolCall} from '../../../../frontend/types/chat';
import {knowledgeSources, toolTarget} from '../../../utils/chatActivity';
import SourceLink from './SourceLink';
import {computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function ChatActivitySources(props: {tools: ChatMessageToolCall[]} & ComponentProps) {
	const store = useMainStore();
	const searches = computed(() => props.tools.map(tool => ({tool, sources: knowledgeSources(tool)})).filter(search => search.sources.length > 0));

	return (
		<If when={searches.value.length}>
			<View class={cx('shrink min-w-auto flex flex-col gap-1.5', props.class)} testID='knowledge-sources'>
				<Each of={each(searches.value)} key={search => search.tool.tool_call_id}>
					{search => (
						<View class='shrink flex flex-wrap items-center gap-x-1 gap-y-1.5'>
							<Text class='shrink min-w-auto mr-1.5 text-[13px] text-muted-foreground' role='header' accessibilityLevel={3}>
								{store.getTranslation('chat.activity.sources')}
								<If when={searches.value.length > 1 && toolTarget(search().tool.input_args)}>
									{' · '}
									{toolTarget(search().tool.input_args)}
								</If>
							</Text>
							<Each of={each(search().sources)} key={source => source.n}>
								{source => (
									<SourceLink
										class={cx(
											'max-w-64 truncate rounded-md px-1.5 py-0.5 text-[13px] text-foreground transition-colors',
											source().url ? 'hover:bg-muted focus-ring-visible' : ''
										)}
										url={source().url}
										accessibilityHint={source().text}
										testID='knowledge-source-chip'
									>
										<Text class='tabular-nums text-muted-foreground'>
											{'['}
											{source().n}
											{']'}
										</Text>
										<Text>
											{` ${source().title}`}
											{source().section ? ` › ${source().section}` : ''}
											{source().page ? ` (${store.getTranslation('knowledge.search.page', {page: String(source().page)})})` : ''}
										</Text>
									</SourceLink>
								)}
							</Each>
						</View>
					)}
				</Each>
			</View>
		</If>
	);
}
