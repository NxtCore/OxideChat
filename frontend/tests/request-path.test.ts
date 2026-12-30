import {describe, expect, test} from 'bun:test';
import {requestPath} from '../scripts/request-path.mjs';

describe('requestPath', () => {
	test('keeps ordinary paths', () => {
		expect(requestPath('/settings/users?page=2')).toBe('/settings/users');
		expect(requestPath('/icons/providers/openai.svg')).toBe('/icons/providers/openai.svg');
		expect(requestPath('/a%20b.txt')).toBe('/a b.txt');
	});

	test('never leaves the root', () => {
		for (const url of ['/../../etc/hosts', '/..%5c..%5c..%5cetc/hosts', '/%2e%2e/%2e%2e/etc/hosts', '/..%2f..%2fetc/hosts', '/icons/providers/..%5c..%5c..%5cetc/hosts', '/%5c%5c..%5cetc/hosts']) {
			expect(requestPath(url)).not.toContain('..');
			expect(requestPath(url)).toEndWith('/etc/hosts');
		}
	});

	test('refuses malformed paths', () => {
		expect(requestPath('/%E0%A4%A')).toBeNull();
		expect(requestPath('/a%00b')).toBeNull();
	});
});
