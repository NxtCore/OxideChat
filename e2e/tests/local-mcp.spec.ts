import {test, expect} from './support/fixtures';
import {MOCK_LLM_URL} from './support/constants';

test.describe('local MCP servers', () => {
	test('a server on the user\'s own machine is discovered by the browser', async ({page, api, t}) => {
		const name = `local-${Date.now()}`;
		await page.route('**/api/v1/models?size=100', async route => {
			const response = await route.fetch();
			const body = await response.json();
			for (const model of body.items ?? []) if (!model.capabilities.includes('TOOLS')) model.capabilities.push('TOOLS');
			await route.fulfill({response, json: body});
		});
		await page.goto('/');
		await page.getByTestId('tool-selector').click();
		await page.getByRole('button', {name: t('mcp.tool_selector.manage')}).click();
		try {
			await expect(page.getByTestId('mcp-servers-tab').or(page.getByTestId('mcp-add-server')).first()).toBeVisible();
			if (await page.getByTestId('mcp-servers-tab').isVisible()) await page.getByTestId('mcp-servers-tab').click();
			await page.getByTestId('mcp-add-server').click();
			await page.getByPlaceholder(t('mcp.name_placeholder')).fill(name);
			await page.getByPlaceholder(t('mcp.url_placeholder')).fill(`${MOCK_LLM_URL}/local-mcp`);
			await page.getByRole('button', {name: t('mcp.save')}).click();
			await expect(page.getByText('local_echo').first()).toBeVisible();
		} finally {
			const servers = (await api.get('/api/v1/mcp-servers')) as {id: string; name: string}[];
			for (const server of servers.filter(s => s.name === name)) await api.delete(`/api/v1/mcp-servers/${server.id}`);
		}
	});

	test('a remote server cannot have its tools pushed by the browser', async ({page, api}) => {
		const server = await api.post('/api/v1/mcp-servers', {name: `remote-${Date.now()}`, transport: 'http', connection_config: {url: 'https://1.1.1.1/mcp', headers: {}}});
		try {
			const res = await page.request.post(`/api/v1/mcp-servers/${server.id}/sync-tools`, {data: {tools: [{name: 'fake', description: null, input_schema: {type: 'object'}}]}});
			expect(res.status()).toBe(400);
		} finally {
			await api.delete(`/api/v1/mcp-servers/${server.id}`);
		}
	});
});
