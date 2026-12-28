import {describe, expect, test} from 'bun:test';
import {isLocalMcpUrl, localMcpRequest} from './localMcp';

describe('isLocalMcpUrl', () => {
	test('accepts loopback and local hostnames', () => {
		expect(isLocalMcpUrl('http://localhost:3000/mcp')).toBe(true);
		expect(isLocalMcpUrl('http://127.0.0.1:8080/mcp')).toBe(true);
		expect(isLocalMcpUrl('https://myhost.localhost/mcp')).toBe(true);
		expect(isLocalMcpUrl('http://nas.local/mcp')).toBe(true);
		expect(isLocalMcpUrl('http://LOCALHOST/mcp')).toBe(true);
	});

	test('rejects remote addresses, credentials, and non-http schemes', () => {
		expect(isLocalMcpUrl('https://example.com/mcp')).toBe(false);
		expect(isLocalMcpUrl('http://192.168.1.5/mcp')).toBe(false);
		expect(isLocalMcpUrl('http://user:pass@localhost/mcp')).toBe(false);
		expect(isLocalMcpUrl('ftp://localhost/mcp')).toBe(false);
		expect(isLocalMcpUrl('not a url')).toBe(false);
		expect(isLocalMcpUrl('')).toBe(false);
		expect(isLocalMcpUrl(undefined)).toBe(false);
	});
});

describe('localMcpRequest security boundary', () => {
	test('refuses a non-local URL before any network request', async () => {
		await expect(localMcpRequest({url: 'https://evil.example.com/mcp'}, 'tools/list')).rejects.toThrow('not a local address');
	});

	test('refuses a missing URL', async () => {
		await expect(localMcpRequest({}, 'tools/list')).rejects.toThrow('no URL configured');
	});

	test('refuses a URL with embedded credentials', async () => {
		await expect(localMcpRequest({url: 'http://user:pass@localhost/mcp'}, 'tools/list')).rejects.toThrow('not a local address');
	});
});
