import {expect, open, test} from 'nsh/test';

test('an image in a button keeps its proportions, and the button wraps it', async () => {
	const app = await open('./generated-image.fixture.tsx', {platform: 'windows', modules: {'nsh/updater': {shellInfo: {nshVersion: '0.11.1', packages: false}}}});
	await app.setViewport(700, 2000);
	await app.waitFor('id:small');
	const size = (id: string) => {
		const {width, height} = app.layout(`id:${id}`)!;
		return [width, height];
	};
	expect(size('square')).toEqual([384, 384]);
	expect(size('wide')).toEqual([598, 299]);
	expect(size('tall')).toEqual([192, 384]);
	expect(size('small')).toEqual([100, 50]);
	for (const name of ['square', 'wide', 'tall', 'small']) expect(size(`${name}-button`)).toEqual(size(name).map(side => side + 2));
});
