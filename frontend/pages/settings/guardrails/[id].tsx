import SettingsGuardEditor from '../../../components/settings/guard/Editor';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {
	titleKey: 'settings.tabs.guardrails',
	titleFallback: 'Guardrail Rule',
	key: route => route.fullPath,
};

export default function PagesSettingsGuardrailsId(props: ComponentProps) {
	return <SettingsGuardEditor />;
}
