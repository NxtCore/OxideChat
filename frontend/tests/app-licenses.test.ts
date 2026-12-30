import {expect, open, test} from 'nsh/test';

const long = Array.from({length: 200}, (_, line) => `line ${line}`).join('\n');

test('the licence screen lists every entry, shows a whole text and goes back step by step', async () => {
	const app = await open('./app-licenses.fixture.tsx', {
		platform: 'android',
		host: {
			params: {
				licenses: [
					['OxideChat', 'own notices'],
					['serde 1.0.0 (MIT)', long],
				],
			},
		},
	});

	expect(app.texts('id:licenses-entry')).toEqual(['OxideChat', 'serde 1.0.0 (MIT)']);
	await app.press('serde 1.0.0 (MIT)');
	expect(app.texts('id:licenses-text').join('\n')).toBe(long);
	await app.press('id:licenses-back');
	expect(app.texts('id:licenses-entry').length).toBe(2);
	await app.press('id:licenses-back');
	expect(app.shows('id:closed')).toBe(true);
});
