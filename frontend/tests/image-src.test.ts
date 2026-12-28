import {expect, test} from 'nsh/test';
import {imageSrcAllowed} from '../lib/image-src';

const origin = 'https://chat.example.com';

test('only blob, image data and http(s) sources pass the scheme allowlist', () => {
	expect(imageSrcAllowed(undefined, origin, true)).toBe(false);
	expect(imageSrcAllowed('', origin, true)).toBe(false);
	expect(imageSrcAllowed('blob:https://chat.example.com/abc', origin, true)).toBe(true);
	expect(imageSrcAllowed('data:image/png;base64,iVBORw0KGgo=', origin, true)).toBe(true);
	expect(imageSrcAllowed('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', origin, true)).toBe(true);
	expect(imageSrcAllowed('data:text/html,<script>alert(1)</script>', origin, true)).toBe(false);
	expect(imageSrcAllowed('data:font/woff2;base64,AA==', origin, true)).toBe(false);
	expect(imageSrcAllowed('javascript:alert(1)', origin, true)).toBe(false);
	expect(imageSrcAllowed('ftp://example.com/x.png', origin, true)).toBe(false);
	expect(imageSrcAllowed('file:///etc/passwd', origin, true)).toBe(false);
});

test('relative paths resolve against the origin', () => {
	expect(imageSrcAllowed('/api/files/123', origin, true)).toBe(true);
	expect(imageSrcAllowed('images/logo.png', origin, true)).toBe(true);
	expect(imageSrcAllowed('/api/files/123', origin, false)).toBe(true);
	expect(imageSrcAllowed('//evil.com/x.png', origin, true)).toBe(false);
	expect(imageSrcAllowed('//evil.com/x.png', origin, false)).toBe(true);
});

test('malformed URLs are refused without throwing', () => {
	expect(imageSrcAllowed('http://[::1', origin, true)).toBe(false);
	expect(imageSrcAllowed('http://[::1', origin, false)).toBe(false);
	expect(imageSrcAllowed('https://exa mple.com/x.png', origin, true)).toBe(false);
});

test('native images load same-origin http(s) only', () => {
	expect(imageSrcAllowed('https://chat.example.com/api/files/1', origin, true)).toBe(true);
	expect(imageSrcAllowed('https://chat.example.com:443/api/files/1', origin, true)).toBe(true);
	expect(imageSrcAllowed('http://chat.example.com/api/files/1', origin, true)).toBe(false);
	expect(imageSrcAllowed('https://evil.example.com/x.png', origin, true)).toBe(false);
	expect(imageSrcAllowed('https://chat.example.com.evil.com/x.png', origin, true)).toBe(false);
	expect(imageSrcAllowed('https://chat.example.com@evil.com/x.png', origin, true)).toBe(false);
});

test('web images leave http(s) origins to the browser CSP but keep the scheme allowlist', () => {
	expect(imageSrcAllowed('https://cdn.example.com/x.png', origin, false)).toBe(true);
	expect(imageSrcAllowed('http://chat.example.com/api/files/1', origin, false)).toBe(true);
	expect(imageSrcAllowed('javascript:alert(1)', origin, false)).toBe(false);
	expect(imageSrcAllowed('data:text/html,x', origin, false)).toBe(false);
	expect(imageSrcAllowed('blob:https://chat.example.com/abc', origin, false)).toBe(true);
});
