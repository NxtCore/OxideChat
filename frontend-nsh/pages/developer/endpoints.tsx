import {View, Text} from 'nsh';
import DeveloperEndpoints from '../../components/developer/Endpoints';
import {useMainStore} from '../../stores';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'developer.endpoints.title', titleFallback: 'Endpoints'};

export default function PagesDeveloperEndpoints(props: ComponentProps) {
	const store = useMainStore();

	return (
		<View class='shrink min-w-auto block w-full space-y-4'>
			<View class='block'>
				<Text class='text-lg font-semibold text-foreground' role='header' accessibilityLevel={2}>
					{store.getTranslation('developer.endpoints.title')}
				</Text>
				<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
					{store.getTranslation('developer.endpoints.hint')}
				</Text>
			</View>
			<DeveloperEndpoints routes />
		</View>
	);
}
