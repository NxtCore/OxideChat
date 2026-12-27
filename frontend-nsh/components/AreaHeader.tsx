import {View, Text} from 'nsh';
import {useEmit} from '../lib/vue';
import {cx} from '../lib/utils';
import {HtmlButton} from '../ui/html';
import {ArrowLeft} from '../lib/icons';
import type {ComponentProps} from '../lib/vue';

export default function AreaHeader(props: {title: string; description: string; backLabel: string} & ComponentProps) {
	const emit = useEmit(props);

	return (
		<View class={cx('shrink min-w-auto block mb-6 px-3 lg:mb-8 lg:shrink-0', props.class)} testID='area-header'>
			<HtmlButton
				class='group -mx-3 mb-4 flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground'
				testID='area-header-back'
				onClick={() => {
					emit('back');
				}}
			>
				<ArrowLeft class='h-4 w-4 transition-transform group-hover:-translate-x-1' />
				<Text class='shrink min-w-auto'>{props.backLabel}</Text>
			</HtmlButton>
			<Text class={cx('text-3xl font-bold tracking-tight text-foreground')} testID='area-header-title' role='header' accessibilityLevel={1}>
				{props.title}
			</Text>
			<Text class='text-base text-muted-foreground' web={{element: 'p'}}>
				{props.description}
			</Text>
		</View>
	);
}
