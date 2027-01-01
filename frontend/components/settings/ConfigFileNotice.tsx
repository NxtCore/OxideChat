import {Text, View} from 'nsh';
import ConfigFileBadge from './ConfigFileBadge';
import {useMainStore} from '../../stores';

/** Says above a form that the configuration file of the server sets it, and what can still be changed here. */
export default function SettingsConfigFileNotice(props: {
	hint:
		| 'provider'
		| 'sign_in'
		| 'role'
		| 'team'
		| 'budget'
		| 'model'
		| 'gateway_model'
		| 'gateway_team'
		| 'tool'
		| 'mcp_server'
		| 'preset'
		| 'arena'
		| 'guardrail'
		| 'notice'
		| 'knowledge_base'
		| 'knowledge_sharing'
		| 'knowledge_models';
	args?: Record<string, string>;
	testID: string;
}) {
	const store = useMainStore();

	return (
		<View class='flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/40 p-4' role='status' testID={props.testID}>
			<ConfigFileBadge />
			<Text class='shrink text-sm text-muted-foreground'>{store.getTranslation(`settings.config_file.${props.hint}_hint`, props.args)}</Text>
		</View>
	);
}
