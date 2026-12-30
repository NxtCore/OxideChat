import {expect, open, test} from 'nsh/test';

async function download(writeFile: (path: string, data: Uint8Array) => Promise<void>) {
	const names: (string | null | undefined)[] = [];
	const app = await open('./image-download.fixture.tsx', {
		platform: 'windows',
		modules: {
			'nsh/updater': {shellInfo: {nshVersion: '0.11.1', packages: false}},
			'nsh/desktop': {
				'FileDialog.saveFile': async ({fileName}: {fileName?: string | null}) => {
					names.push(fileName);
					return `C:\\${fileName}`;
				},
			},
			'fs/promises': {writeFile},
		},
	});
	await app.setViewport(1200, 900);
	await app.waitFor('id:image-download');
	await app.press('id:image-download');
	await app.waitFor('id:image-download-png');
	await app.press('id:image-download-png');
	await app.waitUntil(() => names.length === 1);
	return {app, names};
}

test('a picture is saved with its original bytes and format', async () => {
	const written: [string, number[]][] = [];
	const {app, names} = await download(async (path, data) => void written.push([path, Object.values(data)]));
	await app.waitUntil(() => written.length === 1);
	expect(names).toEqual(['orange-cat.webp']);
	expect(written).toEqual([['C:\\orange-cat.webp', [1, 2, 3]]]);
});

test('a file that cannot be written says so', async () => {
	const {app} = await download(async () => {
		throw new Error('EFBIG');
	});
	await app.waitFor('text:The file could not be saved. Please try again.');
});
