import {mount, signal, Text, View} from 'nsh';
import {connect} from '../lib/shell';

const status = signal('idle');

async function doConnect() {
	status.set('connecting');
	try {
		await connect('https://new.example.com');
		status.set('ok');
	} catch (error) {
		status.set(error instanceof Error ? error.message : String(error));
	}
}

mount(() => (
	<View>
		<Text testID="connect" onPress={doConnect}>
			Connect
		</Text>
		<Text testID="status">{status()}</Text>
	</View>
));
