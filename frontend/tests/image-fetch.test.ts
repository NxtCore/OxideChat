import {expect, test} from 'nsh/test';
import {imageNeedsFetch} from '../ui/html';

const origin = 'https://chat.example.com';

test('same-origin http(s) images go through the host fetch on native', () => {
	expect(imageNeedsFetch('https://chat.example.com/api/files/1', origin)).toBe(true);
	expect(imageNeedsFetch('https://chat.example.com/icons/providers/openai.svg?v=1', origin)).toBe(true);
	expect(imageNeedsFetch('https://chat.example.com/uploads/image.png', origin)).toBe(true);
	expect(imageNeedsFetch('https://chat.example.com:443/api/files/1', origin)).toBe(true);
});

test('data and blob URLs load directly, without a fetch', () => {
	expect(imageNeedsFetch('data:image/png;base64,iVBORw0KGgo=', origin)).toBe(false);
	expect(imageNeedsFetch('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', origin)).toBe(false);
	expect(imageNeedsFetch('blob:https://chat.example.com/abc', origin)).toBe(false);
	expect(imageNeedsFetch('blob:http://localhost:3000/abc', origin)).toBe(false);
});

test('cross-origin and non-http(s) sources are not fetched', () => {
	expect(imageNeedsFetch('https://evil.example.com/x.png', origin)).toBe(false);
	expect(imageNeedsFetch('http://chat.example.com/x.png', origin)).toBe(false);
	expect(imageNeedsFetch('https://chat.example.com.evil.com/x.png', origin)).toBe(false);
	expect(imageNeedsFetch('ftp://chat.example.com/x.png', origin)).toBe(false);
});

test('empty and malformed sources are not fetched', () => {
	expect(imageNeedsFetch(undefined, origin)).toBe(false);
	expect(imageNeedsFetch('', origin)).toBe(false);
	expect(imageNeedsFetch('http://[::1', origin)).toBe(false);
	expect(imageNeedsFetch('not a url', origin)).toBe(false);
});
