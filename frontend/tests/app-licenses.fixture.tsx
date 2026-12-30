import {host, mount, signal, Text} from 'nsh';
import {AppLicenses} from '../lib/app-licenses';

const closed = signal(false);

mount(() => (
	<If when={closed()} else={<AppLicenses licenses={(host.params as {licenses: [string, string][]}).licenses} onClose={() => closed.set(true)} />}>
		<Text testID='closed'>closed</Text>
	</If>
));
