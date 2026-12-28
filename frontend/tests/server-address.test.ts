import {expect, test} from 'nsh/test';
import {isPlainHttp, newerThan, serverAddress} from '../lib/server-address';

test('an address becomes the origin of the server', () => {
	const cases: [string, string | null][] = [
		['chat.example.com', 'https://chat.example.com'],
		[' https://chat.example.com/settings?x=1 ', 'https://chat.example.com'],
		['chat.example.com:8443', 'https://chat.example.com:8443'],
		['http://chat.example.com', 'http://chat.example.com'],
		['http://192.168.1.5:8080', 'http://192.168.1.5:8080'],
		['192.168.1.5:8080', 'https://192.168.1.5:8080'],
		['172.20.0.2', 'https://172.20.0.2'],
		['172.40.0.2', 'https://172.40.0.2'],
		['10.0.0.1', 'https://10.0.0.1'],
		['localhost:3100', 'http://localhost:3100'],
		['127.0.0.1:3100', 'http://127.0.0.1:3100'],
		['[::1]:3100', 'http://[::1]:3100'],
		['[2001:db8::1]', 'https://[2001:db8::1]'],
		['[fc00::1]', 'https://[fc00::1]'],
		['nas:8080', 'https://nas:8080'],
		['nas.local', 'https://nas.local'],
		['10.example.com', 'https://10.example.com'],
		['127.example.com', 'https://127.example.com'],
		['localhost.example.com', 'https://localhost.example.com'],
		['', null],
		['not an address', null],
		['ftp://example.com', null],
		['https://me:secret@example.com', null],
		['https://user:pass@example.com', null],
	];
	for (const [typed, origin] of cases) expect([typed, serverAddress(typed)]).toEqual([typed, origin]);
});

test('only plain http beyond this device is warned about', () => {
	const cases: [string | null, boolean][] = [
		['http://nas:8080', true],
		['http://nas.local', true],
		['http://192.168.1.5:8080', true],
		['http://10.0.0.1', true],
		['http://chat.example.com', true],
		['http://[2001:db8::1]', true],
		['http://127.0.0.1:3100', false],
		['http://localhost', false],
		['http://localhost:3100', false],
		['http://[::1]', false],
		['https://a.b', false],
		['https://chat.example.com', false],
		[null, false],
	];
	for (const [server, expected] of cases) expect([server, isPlainHttp(server)]).toEqual([server, expected]);
});

test('versions compare by number', () => {
	expect(newerThan('0.12.0', '0.11.1')).toBe(true);
	expect(newerThan('0.9.9', '0.11.1')).toBe(false);
	expect(newerThan('0.11.1', '0.11.1')).toBe(false);
	expect(newerThan('1.0.0', '0.11.1')).toBe(true);
});
