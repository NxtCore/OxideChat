import {expect, open, test} from 'nsh/test';

test('moving between known versions keeps the image page and its loaded history', async () => {
	const app = await open('./image-route.fixture.tsx', {platform: 'linux', modules: {'nsh/updater': {shellInfo: {nshVersion: '0.11.1', packages: false}}}});
	await app.waitFor('id:image-download');
	await app.press('id:switch');
	await app.waitUntil(() => app.texts('id:path')[0] === '/images/two');
	await app.waitFor('text:20 × 10');
	await app.waitFor('id:image-download');
	expect(app.texts('id:loads')).toEqual(['1']);
});
