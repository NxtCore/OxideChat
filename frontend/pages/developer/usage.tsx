import {View} from 'nsh';
import SettingsAnalyticsDashboard from '../../components/settings/AnalyticsDashboard';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'developer.nav.usage', titleFallback: 'Usage'};

export default function PagesDeveloperUsage(props: ComponentProps) {
	return (
		<View class='shrink min-w-auto block w-full'>
			<SettingsAnalyticsDashboard isAdmin={false} />
		</View>
	);
}
