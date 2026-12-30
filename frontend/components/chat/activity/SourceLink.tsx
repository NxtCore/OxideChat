import {Dynamic, renderSlot} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function ChatActivitySourceLink(props: {url: string | null} & ComponentProps) {
	return (
		<Dynamic
			class={props.class}
			testID={props.testID}
			accessibilityHint={props.accessibilityHint}
			is={props.url ? 'a' : 'span'}
			href={props.url || undefined}
			target={props.url ? '_blank' : undefined}
			rel={props.url ? 'noopener noreferrer' : undefined}
		>
			{renderSlot(props.children)}
		</Dynamic>
	);
}
