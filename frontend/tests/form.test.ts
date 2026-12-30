import {expect, open, test} from 'nsh/test';

const form = () => open('./form.fixture.tsx', {platform: 'windows', width: 800, height: 600});

test('Enter submits a form only while its submit button is enabled', async () => {
	const app = await form();
	await app.type('id:name', 'abc');
	await app.press('id:toggle-busy');
	await app.submit('id:name');
	expect(app.texts()).toContain('submits 0');
	await app.press('id:toggle-busy');
	await app.submit('id:name');
	expect(app.texts()).toContain('submits 1');
});

test('a form with an empty required field is not submitted', async () => {
	const app = await form();
	await app.submit('id:name');
	await app.press('id:save');
	expect(app.texts()).toContain('submits 0');
});

test('Enter in a popover does not submit the form around its trigger', async () => {
	const app = await form();
	await app.type('id:name', 'abc');
	await app.press('id:open');
	await app.type('id:search', 'x');
	await app.submit('id:search');
	expect(app.texts()).toContain('submits 0');
});
