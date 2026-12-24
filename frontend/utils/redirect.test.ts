import {describe, expect, test} from 'bun:test';
import {safeRedirect, withRedirect} from './redirect';

describe('safeRedirect', () => {
	test('keeps pages of this installation', () => {
		expect(safeRedirect('/share/a-B_9')).toBe('/share/a-B_9');
		expect(safeRedirect('/settings/admin-config?tab=sign_in')).toBe('/settings/admin-config?tab=sign_in');
	});

	test('keeps the longest path the backend accepts', () => {
		const path = `/${'a'.repeat(511)}`;
		expect(safeRedirect(path)).toBe(path);
	});

	test('falls back to the start page for other hosts and malformed values', () => {
		for (const value of [undefined, ['/share/x'], '', 'share/x', '//evil.test', '/\\evil.test', 'https://evil.test', '/a;b', '/a\nb', `/${'a'.repeat(512)}`]) {
			expect(safeRedirect(value)).toBe('/');
		}
	});
});

test('withRedirect only adds a page worth returning to', () => {
	expect(withRedirect('/auth/login', '/share/x')).toBe('/auth/login?redirect=%2Fshare%2Fx');
	expect(withRedirect('/auth/login', '//evil.test')).toBe('/auth/login');
	expect(withRedirect('/auth/login', undefined)).toBe('/auth/login');
});
