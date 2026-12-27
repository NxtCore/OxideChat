import {expect, test} from 'nsh/test';
import {isPlainHttp, newerThan, serverAddress} from '../lib/server-address';

test('an address becomes the origin of the server', () => {
	const cases: [string, string | null][] = [
		['chat.example.com', 'https://chat.example.com'],
		[' https://chat.example.com/settings?x=1 ', 'https://chat.example.com'],
		['chat.example.com:8443', 'https://chat.example.com:8443'],
		['http://chat.example.com', 'http://chat.example.com'],
		['192.168.1.5:8080', 'http://192.168.1.5:8080'],
		['172.20.0.2', 'http://172.20.0.2'],
		['172.40.0.2', 'https://172.40.0.2'],
		['localhost:3100', 'http://localhost:3100'],
		['nas:8080', 'http://nas:8080'],
		['nas.local', 'http://nas.local'],
		['10.example.com', 'https://10.example.com'],
		['', null],
		['not an address', null],
		['ftp://example.com', null],
		['https://me:secret@example.com', null],
	];
	for (const [typed, origin] of cases) expect([typed, serverAddress(typed)]).toEqual([typed, origin]);
});

test('only plain http beyond this device is warned about', () => {
	expect(['http://nas:8080', 'http://127.0.0.1:3100', 'http://localhost', 'https://a.b', null].map(isPlainHttp)).toEqual([true, false, false, false, false]);
});

test('versions compare by number', () => {
	expect(newerThan('0.12.0', '0.11.1')).toBe(true);
	expect(newerThan('0.9.9', '0.11.1')).toBe(false);
	expect(newerThan('0.11.1', '0.11.1')).toBe(false);
	expect(newerThan('1.0.0', '0.11.1')).toBe(true);
});
