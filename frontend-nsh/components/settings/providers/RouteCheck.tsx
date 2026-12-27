import {Text} from 'nsh';
import {HtmlLabel} from '../../../ui/html';
import {ShadCheckbox} from '../../../ui';
import {useMainStore} from '../../../stores';
import type {ProviderSetup} from '../../../composables/useProviderSetup';
import type {Protocol} from '../../../../frontend/types/generated/Protocol';
import {CHAT_PROTOCOLS} from '../../../../frontend/types/generated/protocols';
import {computed} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsProvidersRouteCheck(props: {setup: ProviderSetup; protocol: Protocol} & ComponentProps) {
	const store = useMainStore();
	const served = computed(() => props.setup.servedProtocols.includes(props.protocol));
	const note = computed(() => {
		if (props.setup.ownApi.includes(props.protocol)) return 'settings.providers.protocols_own_api';
		if (props.setup.ownProtocols.includes(props.protocol) && !CHAT_PROTOCOLS.includes(props.protocol)) return 'settings.providers.setup.route_built_in';
		return null;
	});

	return (
		<Text>
			<ShadCheckbox
				id={`provider-route-${props.protocol}`}
				modelValue={served.value}
				disabled={props.setup.locked(props.protocol)}
				onUpdateModelValue={checked => props.setup.toggleProtocol(props.protocol, checked === true)}
			/>
			<HtmlLabel class='w-44 shrink-0 cursor-pointer' for={`provider-route-${props.protocol}`}>
				<Text class='block text-sm font-medium text-foreground'>{store.getTranslation(`developer.protocol.${props.protocol}`)}</Text>
				<If when={note.value}>
					<Text class='block text-xs text-muted-foreground'>{store.getTranslation(note.value)}</Text>
				</If>
			</HtmlLabel>
		</Text>
	);
}
