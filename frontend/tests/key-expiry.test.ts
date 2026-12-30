import {test, expect, open} from 'nsh/test';

test('a malformed expiry cannot create a key without an expiry', async () => {
	const app = await open('./key-expiry.fixture.tsx', {platform: 'android', width: 740, height: 1060});
	await app.type('id:key-name', 'Review');
	expect(app.enabled('text:developer.create.submit')).toBe(true);
	await app.type('id:key-expiry', '02/30/2035, 09:00');
	expect(app.enabled('text:developer.create.submit')).toBe(false);
	expect(app.shows('text:common.invalid_date')).toBe(true);
	await app.clear('id:key-expiry');
	await app.type('id:key-expiry', '12/31/2035, 09:00');
	await app.type('id:key-expiry', 'x');
	expect(app.enabled('text:developer.create.submit')).toBe(false);
	await app.clear('id:key-expiry');
	expect(app.enabled('text:developer.create.submit')).toBe(true);
	await app.type('id:key-expiry', '12/31/2035, 09:00');
	await app.press('text:developer.create.submit');
	expect(app.texts('id:result')).toEqual([new Date('2035-12-31T09:00').toISOString()]);
});
