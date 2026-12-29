import {host, mount, signal, Text, View} from 'nsh';
import {connect, connection, disconnect, followServer, setUpdatesMock, prepareInterface} from '../lib/shell';
import {activeConnection, activeInterface, createUpdatesMock, newInterface, type MockOptions} from './shell-mock';

const status = signal('idle');
const disconnectStatus = signal('idle');
const offers = signal(0);
const dismissals = signal(0);
const log = signal('');
const savedStatus = signal('');
const offered: (() => void)[] = [];
const mock = createUpdatesMock({
	...(host.params ?? {}),
	onEvent: event => {
		log.update(current => current ? `${current},${event}` : event);
		savedStatus.set(JSON.stringify(mock.saved()) ?? 'null');
	},
} as MockOptions);
setUpdatesMock(mock.updates);
savedStatus.set(JSON.stringify(mock.saved()) ?? 'null');

function ask(accept: () => void) {
	offered.push(accept);
	offers.update(count => count + 1);
	return () => dismissals.update(count => count + 1);
}

async function doConnect() {
	status.set('connecting');
	try {
		await connect('https://new.example.com');
		status.set('ok');
	} catch (error) {
		status.set(error instanceof Error ? error.message : String(error));
	}
}

async function doDisconnect() {
	disconnectStatus.set('disconnecting');
	try {
		await disconnect();
		disconnectStatus.set('disconnected');
	} catch (error) {
		disconnectStatus.set(error instanceof Error ? error.message : String(error));
	}
}

function doFollow() {
	followServer(activeConnection, ask, error => status.set(error.reason));
}

async function doVerifyFollow() {
	status.set('verifying');
	try {
		if (!(await prepareInterface())) {
			status.set('restarting');
			return;
		}
		const saved = connection();
		if (saved?.sha256) followServer(saved, ask, error => status.set(error.reason));
		status.set('verified');
	} catch (error) {
		status.set(error instanceof Error ? error.message : String(error));
	}
}

mount(() => (
	<View>
		<Text testID="connect" onPress={() => void doConnect()}>Connect</Text>
		<Text testID="disconnect" onPress={() => void doDisconnect()}>Disconnect</Text>
		<Text testID="follow" onPress={doFollow}>Follow</Text>
		<Text testID="verify-follow" onPress={() => void doVerifyFollow()}>Verify and follow</Text>
		<Text testID="accept-first" onPress={() => offered[0]?.()}>Accept first</Text>
		<Text testID="manifest-active" onPress={() => mock.setManifest(activeInterface)}>Offer active</Text>
		<Text testID="manifest-new" onPress={() => mock.setManifest(newInterface)}>Offer new</Text>
		<Text testID="finish-check" onPress={mock.releaseCheck}>Finish check</Text>
		<Text testID="finish-install" onPress={mock.releaseInstall}>Finish install</Text>
		<Text testID="status">{status()}</Text>
		<Text testID="disconnect-status">{disconnectStatus()}</Text>
		<Text testID="offers">{offers()}</Text>
		<Text testID="dismissals">{dismissals()}</Text>
		<Text testID="log">{log()}</Text>
		<Text testID="saved">{savedStatus()}</Text>
	</View>
));
