import {expect, open, test} from 'nsh/test';

function fixture() {
	return open('./native-editor.fixture.tsx', {platform: 'linux', modules: {'nsh/updater': {shellInfo: {nshVersion: '0.11.1', packages: false}}}});
}

test('the native SVG editor can reopen a saved edit with escaped text, updated colors and hidden parts', async () => {
	const app = await fixture();
	const {original, edited, saved} = JSON.parse(app.texts('id:svg')[0]);
	expect(original.texts).toEqual(['hello']);
	expect(edited.texts).toEqual(['A & B <C>']);
	expect(edited.parts[1].name).toBe('Old box');
	expect(saved).toContain('viewBox="0 0 100 50"');
	expect(saved).toContain('#123456');
	expect(saved).toContain('display:none');
});

test('inline collapsibles leave keyboard shortcuts available', async () => {
	const app = await fixture();
	expect(app.texts('id:layer')).toEqual(['closed']);
	await app.press('id:toggle');
	expect(app.texts('id:layer')).toEqual(['closed']);
	await app.press('id:dialog');
	expect(app.texts('id:layer')).toEqual(['open']);
});
