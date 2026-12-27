import SettingsKnowledgeEditor from '../../../components/settings/knowledge/Editor';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {
	titleKey: 'settings.tabs.knowledge',
	titleFallback: 'Knowledge Source',
	key: route => route.fullPath,
};

export default function PagesSettingsKnowledgeId(props: ComponentProps) {
	return <SettingsKnowledgeEditor />;
}
