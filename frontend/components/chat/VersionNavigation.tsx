import {Text, View} from 'nsh';
import {ChevronLeft, ChevronRight} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {ShadButton} from '../../ui';

export default function VersionNavigation(props: {currentIndex?: number; siblingCount?: number; onNavigate: (direction: 'prev' | 'next') => void}) {
	const store = useMainStore();
	return (
		<If when={(props.siblingCount ?? 0) > 1}>
			<ShadButton
				class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
				type='button'
				variant='ghost'
				size='icon'
				accessibilityLabel={store.getTranslation('chat.message_item.previous_version')}
				disabled={(props.currentIndex ?? 1) <= 1}
				onClick={() => {
					props.onNavigate('prev');
				}}
			>
				<ChevronLeft class='h-3.5 w-3.5' accessibilityElementsHidden />
			</ShadButton>
			<Text class='shrink min-w-10 text-center text-xs tabular-nums text-muted-foreground select-none'>
				{props.currentIndex}
				{'/'}
				{props.siblingCount}
			</Text>
			<ShadButton
				class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
				type='button'
				variant='ghost'
				size='icon'
				accessibilityLabel={store.getTranslation('chat.message_item.next_version')}
				disabled={(props.currentIndex ?? 1) >= (props.siblingCount ?? 1)}
				onClick={() => {
					props.onNavigate('next');
				}}
			>
				<ChevronRight class='h-3.5 w-3.5' accessibilityElementsHidden />
			</ShadButton>
			<View class='shrink block w-px h-4 bg-border/50 mx-0.5' />
		</If>
	);
}
