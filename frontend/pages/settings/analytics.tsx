import SettingsPage from '../../components/settings/SettingsPage';
import SettingsAnalyticsDashboard from '../../components/settings/AnalyticsDashboard';
import {useRoute} from '../../lib/nuxt';
import {computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.analytics', titleFallback: 'Analytics'};

export default function PagesSettingsAnalytics(props: ComponentProps) {
	const route = useRoute();
	const userId = computed(() => {
		const value = route.query.user_id;
		return Array.isArray(value) ? value[0] : value;
	});

	return (
		<SettingsPage>
			<SettingsAnalyticsDashboard isAdmin={true} userId={userId.value} />
		</SettingsPage>
	);
}
