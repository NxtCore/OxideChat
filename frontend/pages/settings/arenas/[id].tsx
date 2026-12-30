import SettingsPresetsEditor from '../../../components/settings/presets/Editor';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {
	titleKey: 'settings.tabs.arenas',
	titleFallback: 'Arena',
	key: route => route.fullPath,
};

export default function PagesSettingsArenasId(props: ComponentProps) {
	return <SettingsPresetsEditor arena />;
}
