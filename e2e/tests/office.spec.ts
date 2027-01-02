import type {Page} from '@playwright/test';
import {uniqueName} from './support/gateway';
import {ADMIN, LLM} from './support/constants';
import {pickModel} from './support/chat';
import {test, expect} from './support/fixtures';
import {addComment, addHeader, addTextBox, openDocument, readComments, readDocument, readHeaders, readTextBoxes, serveOfficeJs} from './support/office';

const PANE = '/office/pane.html';
const WORD = 'https://word-edit.officeapps.live.com/';

test.skip(process.env.E2E_WEB !== 'solid', 'The Nuxt app is frozen and has no Office pane.');

test.beforeEach(async ({page, context, allowErrors}) => {
	allowErrors(/^ResizeObserver loop/);
	await serveOfficeJs(context);
	await page.setViewportSize({width: 380, height: 800});
});

async function signIn(page: Page) {
	const opened = page.waitForEvent('popup');
	await page.getByTestId('office-sign-in-button').click();
	return opened;
}

/** Sends a message that makes the stand-in model call a tool of Word, and returns what the pane answered. */
async function callTool(page: Page, name: string, args: object = {}) {
	const result = page.waitForRequest(request => request.url().endsWith('/stream/tool-result'));
	const composer = page.locator('textarea').first();
	await composer.fill(`CALL ${name} ${JSON.stringify(args)}`);
	await composer.press('Enter');
	const answer = (await result).postDataJSON().result;
	await expect(page.getByTestId('composer-stop')).toHaveCount(0);
	return answer;
}

test('a signed-in browser signs the pane in, which then chats and stays signed in', async ({page, t, seed}) => {
	await page.goto(PANE);
	await signIn(page);
	await pickModel(page, t, seed.model.displayName);

	const sent: {path: string; cookie?: string; authorization?: string}[] = [];
	page.on('request', async request => {
		const {pathname} = new URL(request.url());
		const {cookie, authorization} = await request.allHeaders();
		if (pathname.startsWith('/api/')) sent.push({path: pathname, cookie, authorization});
	});
	const prompt = `Reply with one short word. Ref ${Date.now()}`;
	const composer = page.locator('textarea').first();
	await composer.fill(prompt);
	await composer.press('Enter');
	const reply = page.locator('[data-testid="message"][data-role="assistant"]');
	await expect(reply.locator('.prose').first()).not.toBeEmpty({timeout: 60_000});
	await expect(page.getByTestId('composer-stop')).toHaveCount(0);

	expect(sent.some(({path}) => path.endsWith('/stream'))).toBe(true);
	for (const request of sent) {
		expect(request.authorization, request.path).toMatch(/^Bearer oxo_/);
		expect(request.cookie, request.path).toBeUndefined();
	}
	await expect(page).toHaveURL(new RegExp(`${PANE}$`));

	await page.reload();
	await expect(page.locator('textarea').first()).toBeVisible();
	await expect(page.getByTestId('office-sign-in')).toHaveCount(0);
});

test('the model reads the text selected in the document', async ({page, t, seed}) => {
	test.skip(!LLM.isMock, 'requires the mock LLM stand-in');
	await page.goto(PANE);
	await signIn(page);
	await pickModel(page, t, seed.model.displayName);
	await openDocument(page, ['Term', 'The notice period is ninety days.'], 'The notice period is ninety days.');
	expect(await callTool(page, 'word_read_selection')).toEqual({text: 'The notice period is ninety days.', total_characters: 33, paragraph_ids: ['00000002']});
	const reply = page.locator('[data-testid="message"][data-role="assistant"]');
	await expect(reply.getByText(/^Mock document: .*The notice period is ninety days\./)).toBeVisible();
});

test('the model reads the outline, a section and a search of the document', async ({page, t, seed}) => {
	test.skip(!LLM.isMock, 'requires the mock LLM stand-in');
	await page.goto(PANE);
	await signIn(page);
	await pickModel(page, t, seed.model.displayName);
	await openDocument(page, ['# Contract', 'Between two parties.', '## Term', 'The notice period is [-ninety -]thirty days.', '## Rent', 'The rent is due monthly.']);

	const outline = await callTool(page, 'word_read_outline');
	expect(outline).toMatchObject({paragraphs: 6, headings: [{text: 'Contract', level: 1}, {text: 'Term', level: 2}, {text: 'Rent', level: 2}]});
	const section = outline.headings[1].id;
	expect(await callTool(page, 'word_read_document', {section})).toEqual({
		paragraphs: [
			{id: section, level: 2, text: 'Term'},
			{id: '00000004', text: 'The notice period is thirty days.'},
		],
	});
	expect(await callTool(page, 'word_search', {query: 'NOTICE period'})).toEqual({
		total: 1,
		matches: [{id: '00000004', text: 'The notice period is thirty days.', section: {id: section, text: 'Term'}}],
	});
	expect((await callTool(page, 'word_read_document', {section: 'ffffffff'})).error).toContain('no paragraph');

	await openDocument(page, ['# <<Objective>>', 'My own words.']);
	expect(await callTool(page, 'word_read_document')).toEqual({
		paragraphs: [
			{id: '00000001', level: 1, placeholder: true, text: 'Objective'},
			{id: '00000002', text: 'My own words.'},
		],
	});
});

test('the model edits the document with tracked changes until the user turns editing off', async ({page, t, seed}) => {
	test.skip(!LLM.isMock, 'requires the mock LLM stand-in');
	await page.goto(PANE);
	await signIn(page);
	await pickModel(page, t, seed.model.displayName);
	await openDocument(page, ['# Payment', 'Invoices are due within *30 days* of receipt.', 'Name: <<Your name>>', '', 'Old clause.', '']);
	const edits = [
		{id: '00000002', old_text: 'within 30 days', new_text: 'within 14 days'},
		{id: '00000003', old_text: 'Your name', new_text: 'Ada'},
		{id: '00000002', old_text: 'in three weeks', new_text: 'in two weeks'},
		{id: '00000005', old_text: 'Old clause.', new_text: ''},
	];
	const answer = await callTool(page, 'word_edit', {edits});
	expect(answer.edits).toEqual([
		{id: '00000002', text: 'Invoices are due within 14 days of receipt.'},
		{id: '00000003', text: 'Name: Ada'},
		{id: '00000002', error: expect.stringContaining('The paragraph reads: Invoices are due within 14 days')},
		{id: '00000005', text: ''},
	]);
	const edited = ['# Payment', 'Invoices are due within *[-30-]{+14+} days* of receipt.', 'Name: {+Ada+}', '', '- [-Old clause.-]', '- '];
	expect(await readDocument(page)).toEqual(edited);

	await page.getByTestId('tool-selector').click();
	const word = page.getByTestId('tool-picker').getByTestId('tool-head-office:word');
	await word.click();
	await page.getByTestId('tool-item-word_edit').click();
	await expect(word).toContainText('6/7');
	await page.keyboard.press('Escape');
	const sent = page.waitForRequest(request => request.url().endsWith('/stream'));
	const composer = page.locator('textarea').first();
	await composer.fill(`CALL word_edit ${JSON.stringify({edits: [{...edits[0], old_text: '14', new_text: '7'}]})}`);
	await composer.press('Enter');
	expect((await sent).postDataJSON().office_tools_off).toEqual(['word_edit']);
	await expect(page.locator('[data-testid="message"][data-role="assistant"]').last()).toContainText('Mock reply: CALL word_edit');
	expect(await readDocument(page)).toEqual(edited);

	await page.reload();
	await page.getByTestId('tool-selector').click();
	await expect(word).toContainText('6/7');
});

test('the model removes a section in a text box', async ({page, t, seed}) => {
	test.skip(!LLM.isMock, 'requires the mock LLM stand-in');
	await page.goto(PANE);
	await signIn(page);
	await pickModel(page, t, seed.model.displayName);
	await openDocument(page, ['# Peyton Davis', 'Sales manager']);
	await addTextBox(page, ['# Skills', 'Teamwork']);
	await addTextBox(page, ['# Education', '', 'Degree', 'College']);
	const found = await callTool(page, 'word_search', {query: 'education'});
	expect(found.matches).toMatchObject([{text: 'Education', in: 'text box 2'}]);
	await callTool(page, 'word_edit', {edits: [{id: found.matches[0].id, old_text: 'Education', new_text: ''}]});
	expect(await readTextBoxes(page)).toEqual([
		['# Skills', 'Teamwork'],
		['- # [-Education-]', '- ', '- [-Degree-]', '- [-College-]'],
	]);
	expect(await readDocument(page)).toEqual(['# Peyton Davis', 'Sales manager']);
});

test('the model edits a table, a list and the header, and answers a comment', async ({page, t, seed}) => {
	test.skip(!LLM.isMock, 'requires the mock LLM stand-in');
	await page.goto(PANE);
	await signIn(page);
	await pickModel(page, t, seed.model.displayName);
	await openDocument(page, ['| *Region* | *Q3* |', '| West | [-250-]{+275+} |', '1. Visitors', '  1. Visitors sign in.']);
	await addHeader(page, ['Project Lark']);
	await addComment(page, 'sign in', 'Where?');
	const {paragraphs} = await callTool(page, 'word_read_document');
	expect(paragraphs.map(({text}: {text: string}) => text)).toEqual(['Project Lark', 'Region | Q3', 'West | 275', 'Visitors', 'Visitors sign in.']);
	const [header, , row, , item] = paragraphs.map(({id}: {id: string}) => id);
	const edits = [
		{id: header, old_text: 'Lark', new_text: 'Heron'},
		{id: row, old_text: 'West | 275', new_text: 'West | 275\nEast | 130'},
		{id: item, old_text: 'Visitors sign in.', new_text: 'Visitors sign in.\nVisitors wear a badge.'},
	];
	const answer = await callTool(page, 'word_edit', {edits});
	expect(answer.edits).toMatchObject([{text: 'Project Heron'}, {added: [{text: 'East | 130'}]}, {added: [{text: 'Visitors wear a badge.'}]}]);
	expect(await readHeaders(page)).toEqual([['Project [-Lark-]{+Heron+}']]);
	expect(await readDocument(page)).toEqual([
		'| *Region* | *Q3* |',
		'| West | [-250-]{+275+} |',
		'+ | {+East+} | {+130+} |',
		'1. Visitors',
		'  1.1. Visitors sign in.',
		'+   1.2. {+Visitors wear a badge.+}',
	]);

	const review = await callTool(page, 'word_read_comments_and_changes');
	expect(review.comments).toMatchObject([{text: 'Where?', about: 'sign in', resolved: false}]);
	await callTool(page, 'word_comment', {id: review.comments[0].id, text: 'At the front desk.', resolve: true});
	expect(await readComments(page)).toMatchObject([{text: 'Where?', isResolved: true, replies: ['At the front desk.']}]);
});

test('the model writes into an empty document', async ({page, t, seed}) => {
	test.skip(!LLM.isMock, 'requires the mock LLM stand-in');
	await page.goto(PANE);
	await signIn(page);
	await pickModel(page, t, seed.model.displayName);
	await openDocument(page, ['']);
	const {empty_paragraph: id} = await callTool(page, 'word_read_document');
	await callTool(page, 'word_edit', {edits: [{id, old_text: '', new_text: '# Agenda\n- Budget\nSee you there.'}]});
	expect(await readDocument(page)).toEqual(['# {+Agenda+}', '+ - {+Budget+}', '+ {+See you there.+}']);
});

test('the tool selector lists the tools of Word, and the other tools start off', async ({page, t, seed}) => {
	const tool = {id: '7b1f2c52-6f0e-4b0e-9d5c-0d3f5a3c9e11', name: 'lookup', display_name: 'Lookup', description: 'Not part of Word', source_kind: 'HTTP'};
	await page.route('**/api/v1/tools', route => route.fulfill({json: [tool]}));
	await page.route('**/api/v1/users/@me', async route => {
		if (!route.request().headers().authorization) return route.continue();
		const response = await route.fetch();
		const user = await response.json();
		await route.fulfill({response, json: {...user, preferences: {...user.preferences, default_tools: [tool.id]}}});
	});
	await page.goto(PANE);
	await signIn(page);
	await pickModel(page, t, seed.model.displayName);
	await page.getByTestId('tool-selector').click();
	const picker = page.getByTestId('tool-picker');
	const word = picker.getByTestId('tool-head-office:word');
	await expect(word).toContainText('7/7');
	await expect(word).toContainText(t('chat.tool_selector.office.reading_always_on'));
	await expect(picker).toContainText(t('chat.tool_selector.count', {count: 7}));
	await word.click();
	for (const name of ['word_read_selection', 'word_read_outline', 'word_read_document', 'word_search', 'word_read_comments_and_changes']) {
		const row = picker.getByTestId(`tool-item-${name}`);
		await expect(row).toContainText(t(`office.tools.${name}.name`));
		await expect(row).toHaveAttribute('aria-checked', 'true');
		await expect(row).toBeDisabled();
	}
	const edit = picker.getByTestId('tool-item-word_edit');
	await expect(edit).toContainText(t('office.tools.word_edit.name'));
	await expect(edit).toHaveAttribute('aria-checked', 'true');
	await edit.click();
	await expect(edit).toHaveAttribute('aria-checked', 'false');
	await word.locator('xpath=preceding-sibling::button').click();
	await expect(word).toContainText('7/7');
	await expect(picker.getByText(t('chat.tool_selector.save_as_defaults'))).toHaveCount(0);
	const other = picker.getByRole('checkbox').filter({hasText: tool.display_name});
	await expect(other).toHaveAttribute('aria-checked', 'false');
	await other.click();
	await expect(other).toHaveAttribute('aria-checked', 'true');
});

test('the tool selector says when the model cannot read the document', async ({page, t, seed}) => {
	await page.route('**/api/v1/models?*', async route => {
		const response = await route.fetch();
		const body = await response.json();
		for (const model of body.items ?? []) model.capabilities = ['VISION'];
		await route.fulfill({response, json: body});
	});
	await page.goto(PANE);
	await signIn(page);
	await pickModel(page, t, seed.model.displayName);
	await page.getByTestId('tool-selector').click();
	const picker = page.getByTestId('tool-picker');
	await expect(picker).toContainText(t('chat.tool_selector.office.no_tool_support'));
	await expect(picker.getByTestId('tool-head-office:word')).toContainText('0/7');
});

test('a guard rule refuses document text once documents are checked', async ({page, t, api, seed}) => {
	test.skip(!LLM.isMock, 'requires the mock LLM stand-in');
	const rule = await api.post('/api/v1/admin/guard/rules', {
		name: uniqueName('Document rule'),
		enabled: true,
		mode: 'enforce',
		priority: 0,
		applies_to: ['web_chat'],
		flow: {
			v: 1,
			nodes: [
				{
					type: 'decision',
					id: 'check',
					model_id: seed.model.id,
					policy: {description: 'it contains the exact word BLOCKME.', positive_examples: [], negative_examples: [], categories: []},
					threshold: 0.5,
					timeout_ms: 30000,
					context_messages: 0,
				},
				{type: 'block', id: 'match', message: null, show_reason: false},
				{type: 'pass', id: 'no_match'},
				{type: 'block', id: 'error', message: null, show_reason: false},
			],
			edges: [
				{from: 'check', to: 'match', on: 'match'},
				{from: 'check', to: 'no_match', on: 'no_match'},
				{from: 'check', to: 'error', on: 'error'},
			],
		},
	});
	try {
		await api.put(`/api/v1/admin/guard/rules/${rule.id}/assignments`, {targets: [{kind: 'user', id: seed.adminId}]});
		await page.goto(PANE);
		await signIn(page);
		await pickModel(page, t, seed.model.displayName);
		await openDocument(page, ['The secret is BLOCKME.']);
		const reply = page.locator('[data-testid="message"][data-role="assistant"]');
		await callTool(page, 'word_read_document');
		await expect(reply.last()).toContainText('The secret is BLOCKME.');

		await api.put('/api/v1/admin/guard/settings', {check_documents: true});
		await callTool(page, 'word_read_document');
		await expect(reply.last()).toContainText(t('guard.blocked'));
		await expect(reply.last().getByText('Mock document: The secret')).toHaveCount(0);
	} finally {
		await api.put('/api/v1/admin/guard/settings', {check_documents: false});
		await api.delete(`/api/v1/admin/guard/rules/${rule.id}`);
	}
});

test('ending the session in the settings signs the pane out', async ({page, api}) => {
	await page.goto(PANE);
	await signIn(page);
	await expect(page.locator('textarea').first()).toBeVisible();

	const sessions = await api.get<{id: string; client: string; created_at: string}[]>('/api/v1/users/@me/sessions');
	const office = sessions.filter(({client}) => client === 'office');
	expect(office.length).toBeGreaterThan(0);
	for (const {id} of office) await api.delete(`/api/v1/users/@me/sessions/${id}`);

	await page.reload();
	await expect(page.getByTestId('office-sign-in')).toBeVisible();
});

test('signing out in the pane keeps the browser signed in', async ({page, api, t}) => {
	await page.goto(PANE);
	await signIn(page);
	await page.locator('header button').first().click();
	await page.getByTestId('user-menu-trigger').click();
	await expect(page.getByTestId('sidebar-import-chats')).toHaveCount(0);
	await page.getByText(t('sidebar.logout'), {exact: true}).click();
	await expect(page.getByTestId('office-sign-in')).toBeVisible();
	await api.get('/api/v1/users/@me');
});

test('settings open in the browser and not in the pane', async ({page, t}) => {
	await page.goto(PANE);
	await signIn(page);
	await page.locator('header button').first().click();
	await page.getByTestId('user-menu-trigger').click();
	const opened = page.waitForEvent('popup');
	await page.getByText(t('settings.title'), {exact: true}).click();
	await expect(await opened).toHaveURL(/\/settings/);
	await expect(page).toHaveURL(new RegExp(`${PANE}$`));
	await expect(page.locator('textarea').first()).toBeVisible();
});

test.describe('without a signed-in browser', () => {
	test.use({storageState: {cookies: [], origins: []}});

	test('the sign-in window shows the login page first', async ({page}) => {
		await page.goto(PANE);
		const window = await signIn(page);
		await window.locator('#email').fill(ADMIN.email);
		await window.locator('#password').fill(ADMIN.password);
		await window.locator('#password').press('Enter');
		await expect(page.locator('textarea').first()).toBeVisible();
		expect(window.isClosed()).toBe(true);
	});
});

test.describe('in a frame', () => {
	test.skip(({browserName}) => browserName !== 'chromium', 'The other browsers refuse to show a page without HTTPS in one that has it.');
	test.use({permissions: async ({browserName}, use) => use(browserName === 'chromium' ? ['local-network-access'] : [])});

	async function frame(page: Page, host: string, address: string) {
		await page.route(host, route => route.fulfill({contentType: 'text/html', body: `<iframe src="${address}" allow="local-network-access" width="360" height="700"></iframe>`}));
		await page.goto(host);
		return page.frameLocator('iframe');
	}

	test('Word on the web shows the pane, where neither a login cookie nor the clipboard is available', async ({page, baseURL, t}) => {
		const pane = await frame(page, WORD, baseURL + PANE);
		const opened = page.waitForEvent('popup');
		await pane.getByTestId('office-sign-in-button').click();
		await opened;
		const composer = pane.locator('textarea').first();
		await expect(composer).toBeVisible();

		const prompt = `Say hi. Ref ${Date.now()}`;
		await composer.fill(prompt);
		await composer.press('Enter');
		await expect(pane.getByTestId('composer-stop')).toHaveCount(0);
		const message = pane.locator('[data-testid="message"][data-role="user"]');
		await message.hover();
		await message.getByRole('button', {name: t('chat.message_item.copy_message')}).click();
		await composer.click();
		await composer.press('ControlOrMeta+v');
		await expect(composer).toHaveValue(prompt);
	});

	for (const [host, path] of [['https://attacker.example/', PANE], [WORD, '/office/sign-in.html'], [WORD, '/']] as const) {
		test(`${host} cannot frame ${path}`, async ({page, baseURL, allowErrors}) => {
			allowErrors(/frame-ancestors/);
			const refused = page.waitForEvent('console', message => message.text().includes('frame-ancestors'));
			await frame(page, host, baseURL + path);
			await refused;
		});
	}
});

test('admins download a manifest for this server', async ({page, t, baseURL}) => {
	await page.goto('/settings/admin-config');
	const link = page.getByTestId('config-office-manifest');
	await expect(link).toHaveText(t('settings.admin_config.office_download'));
	const manifest = await page.request.get((await link.getAttribute('href'))!);
	expect(manifest.headers()['content-disposition']).toContain('attachment');
	const addresses = [...(await manifest.text()).matchAll(/DefaultValue="(http[^"]+\.(?:png|html))"/g)].map(match => match[1]!);
	expect(addresses.length).toBeGreaterThan(4);
	for (const address of addresses) {
		expect(address.startsWith(`${baseURL}/office/`)).toBe(true);
		const response = await page.request.get(address);
		expect(response.headers()['content-type'], address).toContain(address.endsWith('.png') ? 'image/png' : 'text/html');
	}
});
