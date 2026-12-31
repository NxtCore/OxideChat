import {Text} from 'nsh';
import {ShadBadge} from '../../ui';
import {useMainStore} from '../../stores';

/** Marks what the configuration file of the server sets, so it is read-only here. */
export default function SettingsConfigFileBadge() {
	const store = useMainStore();

	return (
		<ShadBadge variant='outline' testID='config-file-badge'>
			<Text class='shrink min-w-auto'>{store.getTranslation('settings.config_file.badge')}</Text>
		</ShadBadge>
	);
}
