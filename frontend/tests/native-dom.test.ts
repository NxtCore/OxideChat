import {expect, test} from 'nsh/test';
import DOMPurify from 'dompurify';
import {cookieJar, matchesMedia, openDocument} from '../lib/native-dom';

const purifier = DOMPurify(openDocument());

test('the native document lets DOMPurify sanitize', () => {
	expect(purifier.isSupported).toBe(true);
	const clean = (html: string) => purifier.sanitize(html);
	expect(clean('<p onclick="x()">a<script>alert(1)</script><b>c</b></p>')).toBe('<p>a<b>c</b></p>');
	expect(clean('<a href="javascript:alert(1)">x</a>')).toBe('<a>x</a>');
	expect(clean('<img src="x" onerror="alert(1)">')).toBe('<img src="x">');
	expect(clean('x<iframe src="y"></iframe><object data="z"></object>')).toBe('x');
	expect(clean('<svg onload="x()"><g><script>1</script><path d="M0 0" onclick="x()"/></g></svg>')).toBe('<svg><g><path d="M0 0" /></g></svg>');
	expect(clean('<svg><foreignObject><iframe src="x"></iframe><p onclick="x()">t</p></foreignObject></svg>')).not.toMatch(/iframe|onclick/);
	expect(clean('<div><math><mtext><table><mglyph><style><img src onerror=alert(1)></style></mglyph></table></mtext></math></div>')).not.toMatch(/onerror/);
});

test('cookies are kept in memory only, replaced and expire', () => {
	const origin = 'https://example.com';
	let now = 1000;
	const jar = cookieJar(origin, undefined, () => now);
	jar.take(['session=a=b; HttpOnly; Path=/; Max-Age=60', 'theme=dark; Path=/'], `${origin}/api`);
	expect(jar.header(`${origin}/api`)).toBe('session=a=b; theme=dark');
	now += 61_000;
	expect(jar.header(`${origin}/api`)).toBe('theme=dark');
	jar.take(['theme=; Max-Age=0'], `${origin}/api`);
	expect(jar.header(`${origin}/api`)).toBe('');
});

test('cookies are never persisted to storage', () => {
	const origin = 'https://example.com';
	const values = new Map<string, string>();
	const storage = {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => void values.set(key, value),
		removeItem: (key: string) => void values.delete(key),
	};
	const jar = cookieJar(origin, storage);
	jar.take(['session=secret; HttpOnly; Path=/'], `${origin}/api`);
	expect(values.size).toBe(0);
	expect(jar.header(`${origin}/api`)).toBe('session=secret');
});

test('old persisted cookie records are removed without being read', () => {
	const origin = 'https://example.com';
	const values = new Map<string, string>([['cookies', JSON.stringify({session: {value: 'old-secret'}})]]);
	const storage = {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => void values.set(key, value),
		removeItem: (key: string) => void values.delete(key),
	};
	const jar = cookieJar(origin, storage);
	expect(values.has('cookies')).toBe(false);
	expect(jar.header(`${origin}/api`)).toBe('');
});

test('HttpOnly cookies are hidden from document.cookie and protected from overwrite', () => {
	const origin = 'https://example.com';
	const jar = cookieJar(origin);
	jar.take(['session=secret; HttpOnly; Path=/', 'theme=dark; Path=/'], `${origin}/api`);
	expect(jar.documentCookie(`${origin}/api`)).toBe('theme=dark');
	expect(jar.documentCookie(`${origin}/api`)).not.toContain('session');
	jar.setDocumentCookie('session=attacker; Path=/', `${origin}/api`);
	expect(jar.header(`${origin}/api`)).toContain('session=secret');
	expect(jar.header(`${origin}/api`)).not.toContain('session=attacker');
});

test('document.cookie can set and read non-HttpOnly cookies', () => {
	const origin = 'https://example.com';
	const jar = cookieJar(origin);
	jar.setDocumentCookie('sidebar_state=true; path=/; max-age=604800', `${origin}/`);
	expect(jar.documentCookie(`${origin}/`)).toBe('sidebar_state=true');
	expect(jar.header(`${origin}/`)).toBe('sidebar_state=true');
});

test('Secure cookies are only sent over HTTPS', () => {
	const httpsJar = cookieJar('https://example.com');
	httpsJar.take(['secure=1; Secure; Path=/', 'insecure=1; Path=/'], 'https://example.com/api');
	expect(httpsJar.header('https://example.com/api')).toBe('secure=1; insecure=1');
	expect(httpsJar.header('http://example.com/api')).toBe('');

	const httpJar = cookieJar('http://example.com');
	httpJar.take(['secure=1; Secure; Path=/', 'insecure=1; Path=/'], 'http://example.com/api');
	expect(httpJar.header('http://example.com/api')).toBe('insecure=1');
});

test('take rejects Set-Cookie from non-server URLs', () => {
	const jar = cookieJar('https://example.com');
	jar.take(['session=stolen; Path=/'], 'https://evil.com/api');
	expect(jar.header('https://example.com/api')).toBe('');
});

test('take rejects Secure cookies received over plaintext HTTP', () => {
	const jar = cookieJar('http://example.com');
	jar.take(['secure=1; Secure; Path=/'], 'http://example.com/api');
	expect(jar.header('http://example.com/api')).toBe('');
});

test('setDocumentCookie rejects non-server URLs', () => {
	const jar = cookieJar('https://example.com');
	jar.setDocumentCookie('session=stolen; Path=/', 'https://evil.com/');
	expect(jar.header('https://example.com/')).toBe('');
});

test('cookies are only sent to the origin that set them', () => {
	const origin = 'https://example.com';
	const jar = cookieJar(origin);
	jar.take(['session=secret; Path=/'], `${origin}/api`);
	expect(jar.header(`${origin}/api`)).toBe('session=secret');
	expect(jar.header(`https://evil.com/api`)).toBe('');
	expect(jar.header(`https://sub.example.com/api`)).toBe('');
});

test('cookies enforce path matching', () => {
	const origin = 'https://example.com';
	const jar = cookieJar(origin);
	jar.take(['admin=1; Path=/admin', 'root=1; Path=/'], `${origin}/admin`);
	expect(jar.header(`${origin}/admin/users`)).toBe('admin=1; root=1');
	expect(jar.header(`${origin}/api`)).toBe('root=1');
	expect(jar.header(`${origin}/administrator`)).toBe('root=1');
});

test('cookies from a different domain are rejected', () => {
	const origin = 'https://example.com';
	const jar = cookieJar(origin);
	jar.take(['session=secret; Domain=evil.com; Path=/'], `${origin}/api`);
	jar.take(['session=secret; Domain=ample.com; Path=/'], `${origin}/api`);
	expect(jar.header(`${origin}/api`)).toBe('');
	jar.take(['session=secret; Domain=example.com; Path=/'], `${origin}/api`);
	expect(jar.header(`${origin}/api`)).toBe('session=secret');
});

test('clear removes all cookies for explicit logout', () => {
	const origin = 'https://example.com';
	const jar = cookieJar(origin);
	jar.take(['session=secret; HttpOnly; Path=/', 'theme=dark; Path=/'], `${origin}/api`);
	expect(jar.header(`${origin}/api`)).not.toBe('');
	jar.clear();
	expect(jar.header(`${origin}/api`)).toBe('');
	expect(jar.documentCookie(`${origin}/api`)).toBe('');
});

test('clear increments generation so pre-clear responses are ignored', () => {
	const origin = 'https://example.com';
	const jar = cookieJar(origin);
	expect(jar.generation).toBe(0);
	jar.take(['session=secret; Path=/'], `${origin}/api`);
	const beforeClear = jar.generation;
	jar.clear();
	expect(jar.generation).toBe(beforeClear + 1);
	expect(jar.generation).toBe(1);
	jar.clear();
	expect(jar.generation).toBe(2);
});

test('media queries of the app', () => {
	const phone = {width: 390, scheme: 'dark', reducedMotion: false, mouse: false};
	const desktop = {...phone, width: 1280, mouse: true};
	expect(matchesMedia('(width < 48rem)', phone)).toBe(true);
	expect(matchesMedia('(width < 48rem)', {...phone, width: 768})).toBe(false);
	expect(matchesMedia('(min-width: 768px)', desktop)).toBe(true);
	expect(matchesMedia('(hover: hover) and (pointer: fine)', desktop)).toBe(true);
	expect(matchesMedia('(hover: hover) and (pointer: fine)', phone)).toBe(false);
	expect(matchesMedia('(prefers-reduced-motion: reduce)', phone)).toBe(false);
	expect(() => matchesMedia('(orientation: landscape)', phone)).toThrow();
});
