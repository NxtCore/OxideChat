import {Markup} from '../../ui/html';
import {useMarkdown} from '../../composables/useMarkdown';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatNoticeBody(props: {body: string} & ComponentProps) {
	const {renderComplete} = useMarkdown();
	const html = computed(() => renderComplete(props.body));

	return <Markup class='shrink min-w-auto prose prose-sm dark:prose-invert mt-1 max-w-none text-xs text-inherit' html={html.value} />;
}
