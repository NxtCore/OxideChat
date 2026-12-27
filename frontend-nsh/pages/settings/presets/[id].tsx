import SettingsPresetsEditor from '../../../components/settings/presets/Editor';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {
	titleKey: 'settings.tabs.presets',
	titleFallback: 'Preset',
	key: route => route.fullPath,
};

export default function PagesSettingsPresetsId(props: ComponentProps) {
	return <SettingsPresetsEditor />;
}
