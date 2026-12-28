import {Text} from 'nsh';
import {useEmit, renderSlot} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlButton} from '../../../ui/html';
import {ChevronRight} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {ActivityStep} from '../../../utils/chatActivity';
import type {ComponentProps} from '../../../lib/vue';

export default function ChatActivityToggle(
	props: {
		open: boolean;
		title: string;
		live: boolean;
		elapsed: string | null;
		failed: number;
		steps: ActivityStep[];
	} & ComponentProps
) {
	const emit = useEmit(props);
	const store = useMainStore();

	return (
		<HtmlButton
			class={cx('shrink min-w-auto', props.class)}
			type='button'
			testID='reasoning-toggle'
			onClick={() => {
				emit('toggle');
			}}
			accessibilityState={{expanded: props.open}}
		>
			<Text class={cx('shrink truncate', props.live ? 'activity-shimmer' : '')}>{props.title}</Text>
			<If when={props.live && props.elapsed}>
				<Text class='shrink-0 tabular-nums opacity-70'>{props.elapsed}</Text>
			</If>
			<If when={props.failed}>
				<Text class='shrink-0 text-destructive'>{store.getTranslation('chat.activity.failed', {count: String(props.failed)})}</Text>
			</If>
			<If when={props.steps.length}>
				<ChevronRight class={cx('h-3.5 w-3.5 shrink-0 transition-transform duration-200', props.open ? 'rotate-90' : '')} accessibilityElementsHidden />
			</If>
			{renderSlot(props.children)}
		</HtmlButton>
	);
}
