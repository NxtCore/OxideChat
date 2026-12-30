import {View, Text} from 'nsh';
import {each} from '../lib/vue';
import {cx} from '../lib/utils';
import {HtmlA} from '../ui/html';
import {Github} from '../lib/icons';
import {useMainStore} from '../stores';
import {OMNIFERENCE_GITHUB, OXIDECHAT_GITHUB} from '../../legacy/utils/links';
import type {ComponentProps} from '../lib/vue';

export default function OpenSourceLinks(props: ComponentProps) {
	const store = useMainStore();
	const links = [
		{name: 'OxideChat', href: OXIDECHAT_GITHUB},
		{name: 'Omniference', href: OMNIFERENCE_GITHUB},
	];

	return (
		<View class={cx('shrink min-w-auto block space-y-1 text-xs text-muted-foreground', props.class)} testID='open-source-links'>
			<Text web={{element: 'p'}}>{store.getTranslation('open_source.label')}</Text>
			<View class='flex flex-wrap gap-x-3 gap-y-1'>
				<Each of={each(links)} key={link => link.name}>
					{link => (
						<HtmlA
							class='shrink min-w-auto inline-flex items-center gap-1 hover:text-foreground'
							href={link().href}
							target='_blank'
							rel='noopener noreferrer'
						>
							<Github class='h-3.5 w-3.5' />
							<Text class='shrink min-w-auto'>{link().name}</Text>
						</HtmlA>
					)}
				</Each>
				<HtmlA class='shrink min-w-auto hover:text-foreground' href={`${window.location.origin}/licenses.txt`} target='_blank' rel='noopener noreferrer'>
					<Text class='shrink min-w-auto'>{store.getTranslation('open_source.licenses')}</Text>
				</HtmlA>
			</View>
		</View>
	);
}
