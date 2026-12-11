import {test, expect} from './support/fixtures';
import {MOCK_IDP_URL} from './support/constants';
import type {Page, Route} from '@playwright/test';

/** Makes every chat model offer tools, so the composer shows the tool selector. */
async function withTools(page: Page) {
	await page.route('**/api/v1/models?size=100', async route => {
		const response = await route.fetch();
		const body = await response.json();
		for (const model of body.items ?? []) if (!model.capabilities.includes('TOOLS')) model.capabilities.push('TOOLS');
		await route.fulfill({response, json: body});
	});
}

async function openMcpManager(page: Page, t: (key: string) => string) {
	await page.getByTestId('tool-selector').click();
	await page.getByRole('button', {name: t('mcp.tool_selector.manage')}).click();
}

async function connect(page: Page, server: string, label: string) {
	const section = page.getByTestId(`mcp-accounts-${server}`);
	await section.getByTestId('mcp-account-add').click();
	await section.getByTestId('mcp-account-label').fill(label);
	await section.getByTestId('mcp-account-connect').click();
	await expect(page.getByTestId(`mcp-accounts-${server}`).getByTestId(`mcp-account-${label}`)).toBeVisible();
}

test.describe('MCP servers with OAuth', () => {
	test('users connect several accounts, pick them per chat and disconnect them', async ({page, api, t}) => {
		const name = `oauth-${Date.now()}`;
		const server = await api.post('/api/v1/admin/mcp-servers', {name, transport: 'http', connection_config: {url: `${MOCK_IDP_URL}/mcp`, headers: {}, oauth: {}}});
		try {
			await withTools(page);
			await page.goto('/');
			await openMcpManager(page, t);

			const section = page.getByTestId(`mcp-accounts-${name}`);
			await section.getByTestId('mcp-account-add').click();
			const label = section.getByTestId('mcp-account-label');
			const submit = section.getByTestId('mcp-account-connect');
			await label.fill('Work');
			const request = new Promise<Route>(resolve => {
				page.route(`**/mcp-servers/${server.id}/connections`, route => resolve(route), {times: 1});
			});
			await submit.click();
			const route = await request;
			await expect(submit).toHaveText(t('mcp.accounts.connecting'));
			await expect(submit).toBeDisabled();
			await expect(submit.locator('.animate-spin')).toBeVisible();
			await expect(label).toBeDisabled();
			await route.fulfill({status: 400, json: {}});
			await expect(submit).toHaveText(t('mcp.accounts.connect'));
			await expect(submit).toBeEnabled();
			await expect(label).toHaveValue('Work');
			await submit.click();
			await expect(section.getByTestId('mcp-account-Work')).toContainText('@e2e.test');
			await connect(page, name, 'Privtae');
			const before = await api.get('/api/v1/mcp-connections');
			const original = before.connections.find((c: {server_id: string; label: string}) => c.server_id === server.id && c.label === 'Privtae');
			await section.getByTestId('mcp-account-Privtae').getByTestId('mcp-account-actions').click();
			await page.getByTestId('mcp-account-rename').click();
			const rename = section.getByTestId('mcp-rename-label');
			await expect(rename).toHaveValue('Privtae');
			await rename.fill('Work');
			await expect(section.getByTestId('mcp-rename-save')).toBeDisabled();
			await rename.fill(' Private ');
			await section.getByTestId('mcp-rename-save').click();
			await expect(section.getByTestId('mcp-account-Private')).toBeVisible();
			const after = await api.get('/api/v1/mcp-connections');
			expect(after.connections).toContainEqual(expect.objectContaining({id: original.id, label: 'Private'}));

			await section.getByTestId('mcp-account-add').click();
			await section.getByTestId('mcp-account-label').fill(' Work ');
			await expect(section.getByTestId('mcp-account-connect')).toBeDisabled();
			await section.getByRole('button', {name: t('mcp.cancel')}).click();
			const discovered = await api.post(`/api/v1/admin/mcp-servers/${server.id}/discover`);
			expect(discovered.tools.map((tool: {name: string}) => tool.name)).toContain('whoami');

			await page.route('**/api/v1/tools', route => route.fulfill({json: Array.from({length: 44}, (_, i) => ({
				id: crypto.randomUUID(), name: 'tool' + i, source_kind: 'MCP', mcp_server_id: server.id, mcp_server_name: 'Mintlify',
			}))}));
			await page.reload();
			await page.getByTestId('tool-selector').click();
			const picker = page.getByTestId('tool-picker');
			await picker.getByText(t('chat.tool_selector.select_all'), {exact: true}).click();
			await expect(picker).toContainText('44/44');
			const accountPicker = page.getByTestId('tool-picker-accounts');
			await expect(accountPicker).toContainText('2/2');
			await page.setViewportSize({width: 375, height: 720});
			await expect(picker).toBeInViewport({ratio: 1});
			await accountPicker.click();
			const accounts = page.getByTestId('composer-mcp-accounts');
			await expect(accounts.getByTestId('composer-mcp-account-Work')).toBeVisible();
			await accounts.getByTestId('composer-mcp-account-Private').click();
			await expect(accounts.getByTestId('composer-mcp-account-Private').getByRole('switch')).not.toBeChecked();
			await expect(accounts).toBeInViewport({ratio: 1});
			await page.setViewportSize({width: 1280, height: 720});
			await accounts.getByRole('button', {name: t('settings.back')}).click();
			await expect(accountPicker).toContainText('1/2');
			await accountPicker.click();
			await page.getByTestId('composer-manage-accounts').click();
			await section.getByTestId('mcp-account-Private').getByTestId('mcp-account-actions').click();
			await page.getByTestId('mcp-account-disconnect-Private').click();
			await expect(section.getByTestId('mcp-account-Private')).toContainText(t('mcp.accounts.confirm', {label: 'Private'}));
			await section.getByTestId('mcp-confirm-disconnect').click();
			await expect(section.getByTestId('mcp-account-Private')).toBeHidden();
			await page.keyboard.press('Escape');
			await page.route('**/api/v1/mcp-connections', async route => {
				const response = await route.fetch();
				const body = await response.json();
				for (const c of body.connections) if (c.server_id === server.id) c.needs_reconnect = true;
				await route.fulfill({response, json: body});
			});
			await page.getByTestId('tool-selector').click();
			await accountPicker.click();
			await expect(accounts.getByTestId('composer-mcp-account-Work')).toContainText(t('mcp.accounts.needs_reconnect'));
			await page.getByTestId('composer-manage-accounts').click();
			const work = section.getByTestId('mcp-account-Work');
			await expect(work).toContainText(t('mcp.accounts.needs_reconnect'));
			await page.unroute('**/api/v1/mcp-connections');
			await work.getByTestId('mcp-reconnect').click();
			await expect(page.getByText(t('mcp.accounts.connected')).first()).toBeVisible();
			await expect(work).toBeVisible();
			await expect(work.getByTestId('mcp-reconnect')).toBeHidden();
			const listed = await api.get('/api/v1/mcp-connections');
			expect(listed.connections.filter((c: {server_id: string}) => c.server_id === server.id).map((c: {label: string}) => c.label)).toEqual(['Work']);
		} finally {
			await api.delete(`/api/v1/admin/mcp-servers/${server.id}`);
		}
	});

	test('a cancelled sign-in comes back as an error and stores nothing', async ({page, api, t}) => {
		const name = `oauth-cancel-${Date.now()}`;
		const server = await api.post('/api/v1/admin/mcp-servers', {name, transport: 'http', connection_config: {url: `${MOCK_IDP_URL}/mcp`, headers: {}, oauth: {}}});
		try {
			await page.goto('/?mcp_error=sign_in_cancelled');
			await expect(page.getByText(t('mcp.error.sign_in_cancelled'))).toBeVisible();
			await expect(page).not.toHaveURL(/mcp_error/);
			const started = await api.post(`/api/v1/mcp-servers/${server.id}/connections`, {label: 'Work'});
			const state = new URL(started.authorization_url).searchParams.get('state');
			await page.goto(`/api/v1/mcp/oauth/callback?state=${state}&error=access_denied`);
			await expect(page.getByText(t('mcp.error.sign_in_cancelled'))).toBeVisible();
			const listed = await api.get('/api/v1/mcp-connections');
			expect(listed.connections.filter((c: {server_id: string}) => c.server_id === server.id)).toEqual([]);
		} finally {
			await api.delete(`/api/v1/admin/mcp-servers/${server.id}`);
		}
	});
});
