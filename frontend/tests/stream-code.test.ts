import {expect, open, test} from 'nsh/test';

test('a code block gets its colours when it ends, not at every token', async () => {
	const app = await open('./stream-code.fixture.tsx', {platform: 'linux', modules: {'nsh/updater': {shellInfo: {nshVersion: '0.11.1', packages: false}}}});
	await app.waitFor('id:ended');
	expect(app.texts('id:growing')).toEqual(['false']);
	expect(app.texts('id:ended')).toEqual(['true']);
});
