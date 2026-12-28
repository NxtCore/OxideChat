import {host, mount, Text} from 'nsh';
import {connection, setUpdatesMock, verifyActive} from '../lib/shell';
import {activeConnection, activeInterface, createUpdatesMock} from './shell-mock';

if (host.params?.mock) {
	const mock = createUpdatesMock({connection: activeConnection, manifest: activeInterface});
	setUpdatesMock(mock.updates);
}

let result = '';
try {
	result = JSON.stringify({saved: connection(), verification: verifyActive()});
} catch (error) {
	result = String(error);
}

mount(() => <Text testID="status">{result}</Text>);
