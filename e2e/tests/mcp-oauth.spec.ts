import {test, expect} from './support/fixtures';
import {MOCK_IDP_URL} from './support/constants';
import type {Page} from '@playwright/test';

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

			await connect(page, name, 'Work');
			const section = page.getByTestId(`mcp-accounts-${name}`);
			await expect(section.getByTestId('mcp-account-Work')).toContainText('@e2e.test');
			await connect(page, name, 'Private');

			const discovered = await api.post(`/api/v1/admin/mcp-servers/${server.id}/discover`);
			expect(discovered.tools.map((tool: {name: string}) => tool.name)).toContain('whoami');

			await page.keyboard.press('Escape');
			await page.getByTestId('composer-settings').click();
			const accounts = page.getByTestId('composer-mcp-accounts');
			await expect(accounts.getByTestId('composer-mcp-account-Work')).toBeVisible();
			await accounts.getByTestId('composer-mcp-account-Private').click();
			await expect(page.getByTestId('composer-chip-mcp-accounts')).toBeVisible();
			await page.keyboard.press('Escape');

			await openMcpManager(page, t);
			await section.getByTestId('mcp-account-disconnect-Private').click();
			await expect(section.getByTestId('mcp-account-Private')).toBeHidden();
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
