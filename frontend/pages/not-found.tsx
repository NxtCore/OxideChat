import {Text, View} from 'nsh';
import {navigateTo} from '../lib/nuxt';
import {useMainStore} from '../stores';
import {ShadButton} from '../ui';

export const meta: any = {titleKey: 'errors.not_found', titleFallback: 'Not found'};

export default function PagesNotFound() {
	const store = useMainStore();

	return (
		<View class='flex h-full flex-1 flex-col items-center justify-center gap-4 p-6' testID='page-not-found'>
			<Text class='text-lg font-semibold text-foreground' web={{element: 'h1'}}>
				{store.getTranslation('errors.not_found')}
			</Text>
			<ShadButton variant='outline' onClick={() => navigateTo('/')}>
				<Text>{store.getTranslation('auth.errors.go_home')}</Text>
			</ShadButton>
		</View>
	);
}
