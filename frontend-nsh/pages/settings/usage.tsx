import SettingsPage from '../../components/settings/SettingsPage';
import SettingsAnalyticsDashboard from '../../components/settings/AnalyticsDashboard';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'settings.analytics.my_usage', titleFallback: 'My Usage'};

export default function PagesSettingsUsage(props: ComponentProps) {
	return (
		<SettingsPage>
			<SettingsAnalyticsDashboard isAdmin={false} />
		</SettingsPage>
	);
}
