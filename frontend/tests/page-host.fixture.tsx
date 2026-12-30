import {host, mount, Text} from 'nsh';
import {openPage} from '../lib/page';
import {setUpdatesMock} from '../lib/shell';

const server = 'https://page.example.com';
if (host.params?.active) {
	setUpdatesMock({
		connection: () => JSON.stringify({server, sha256: 'a'.repeat(64), servers: [server]}),
		check: async () => 'null',
		install: async () => 'stale',
		disconnect: () => 'ok',
		verify: () => 'ok',
	} as any);
}

let result = 'idle';
try {
	await openPage();
	const storage = (globalThis as any).localStorage;
	storage.setItem('page-probe', 'stored');
	result = `ok:${storage.getItem('page-probe')}`;
} catch (error) {
	result = String(error);
}

mount(() => <Text testID="result">{result}</Text>);
