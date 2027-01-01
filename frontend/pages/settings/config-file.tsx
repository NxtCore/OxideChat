import {View} from 'nsh';
import SettingsPage from '../../components/settings/SettingsPage';
import SettingsListSkeleton from '../../components/settings/ListSkeleton';
import StatusCard from '../../components/settings/configFile/StatusCard';
import CheckCard from '../../components/settings/configFile/CheckCard';
import ExportCard from '../../components/settings/configFile/ExportCard';
import {onMounted, ref} from '../../lib/vue';
import {useMainStore} from '../../stores';
import {configFileStatus} from '../../composables/api/app';
import {errorMessage} from '../../utils/format';
import type {ConfigFileStatus} from '../../../legacy/types/generated/ConfigFileStatus';

export const meta: any = {titleKey: 'settings.tabs.config_file', titleFallback: 'Configuration file'};

/** Every admin permission; the export describes settings of every area. */
const FULL_ADMIN = 'admin.*';

export default function PagesSettingsConfigFile() {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`settings.config_file.${key}`);
	const status = ref<ConfigFileStatus | null>(null);
	const loading = ref(true);

	onMounted(async () => {
		try {
			status.value = await configFileStatus();
		} catch (e: any) {
			store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			loading.value = false;
		}
	});

	return (
		<SettingsPage title={t('title')} description={t('description')}>
			<View class='space-y-6'>
				<If when={loading.value}>
					<SettingsListSkeleton icon={false} rows={1} />
				</If>
				<If when={status.value}>
					<StatusCard status={status.value as ConfigFileStatus} />
				</If>
				<CheckCard />
				<If when={store.hasPermission(FULL_ADMIN)}>
					<ExportCard hasFile={Boolean(status.value?.file)} />
				</If>
			</View>
		</SettingsPage>
	);
}
