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

test('cookies are kept, replaced and expire', () => {
	const values = new Map<string, string>();
	const storage = {getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value)};
	let now = 1000;
	const jar = cookieJar(storage, () => now);
	jar.take(['session=a=b; HttpOnly; Path=/; Max-Age=60', 'theme=dark; Path=/']);
	expect(jar.header()).toBe('session=a=b; theme=dark');
	expect(cookieJar(storage, () => now).header()).toBe('session=a=b; theme=dark');
	now += 61_000;
	expect(jar.header()).toBe('theme=dark');
	jar.take(['theme=; Max-Age=0']);
	expect(jar.header()).toBe('');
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
