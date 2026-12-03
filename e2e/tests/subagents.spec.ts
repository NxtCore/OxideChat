import type {Page} from '@playwright/test';
import {test, expect, Api} from './support/fixtures';
import {uniqueName} from './support/gateway';
import {AUTH_FILES, MOCK_LLM_KEY, MOCK_LLM_URL, MOCK_PRICING} from './support/constants';

const MAIN = uniqueName('Agent lead');

async function agentsTool(api: Api): Promise<string> {
	const existing = (await api.get('/api/v1/admin/tools')).find((tool: {name: string}) => tool.name === 'agents');
	if (existing) return existing.id;
	const tool = await api.post('/api/v1/admin/tools', {
		name: 'agents',
		display_name: 'Subagents',
		source_kind: 'BUILTIN',
		source_config: {builtin_id: 'agents'},
		functions: [{name: 'spawn_agent', input_schema: {type: 'object', properties: {task: {type: 'string'}}, required: ['task']}}],
	});
	return tool.id;
}

async function send(page: Page, text: string) {
	const composer = page.locator('textarea').first();
	await composer.fill(text);
	await composer.press('Enter');
}

const cards = (page: Page) => page.getByTestId('subagent-card');

test.describe.configure({mode: 'serial'});

// Always runs on the local stand-in, whose chat model starts a fast and a slow subagent whenever the agent tools are offered.
test.describe('subagents', () => {
	let providerId: string;
	let toolId: string;
	let chatId: string;

	test.beforeAll(async ({browser, baseURL}) => {
		const context = await browser.newContext({baseURL, storageState: AUTH_FILES.admin});
		const api = new Api(context.request);
		const provider = await api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('Agents'), base_url: MOCK_LLM_URL, api_key: MOCK_LLM_KEY});
		providerId = provider.id;
		const sync = await api.post(`/api/v1/admin/providers/${providerId}/sync`);
		expect(sync.success, JSON.stringify(sync)).toBe(true);
		const models: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${providerId}/models`);
		const fast = models.find(model => model.model_id.endsWith('/mock-chat'))!;
		const slow = models.find(model => model.model_id.endsWith('/mock-slow'))!;
		toolId = await agentsTool(api);
		for (const model of [fast, slow]) {
			await api.put(`/api/v1/admin/models/${model.id}/pricing`, {pricing: {input: MOCK_PRICING.input, output: MOCK_PRICING.output, tiers: []}});
		}
		await api.patch(`/api/v1/admin/models/${fast.id}`, {display_name: MAIN, enabled_tools: [toolId]});
		await context.close();
	});

	test.afterAll(async ({browser, baseURL}) => {
		const context = await browser.newContext({baseURL, storageState: AUTH_FILES.admin});
		const api = new Api(context.request);
		await api.delete(`/api/v1/admin/tools/${toolId}`);
		await api.delete(`/api/v1/admin/providers/${providerId}`);
		await context.close();
	});

	test('the main agent goes on with the first result, and Stop ends the slow subagent', async ({page, t}) => {
		await page.goto('/');
		await page.getByTestId('model-selector').click();
		const search = page.getByPlaceholder(t('chat.model_selector.search_models'));
		await search.fill(MAIN);
		await page.getByText(MAIN, {exact: true}).last().click();
		await expect(search).toBeHidden();

		await send(page, 'Split this work up');
		await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}/);
		chatId = page.url().match(/chats\/([0-9a-f-]{36})/)![1]!;

		await expect(cards(page)).toHaveCount(2, {timeout: 30_000});
		await expect(cards(page).filter({hasText: 'Fast task'})).toHaveAttribute('data-status', 'done', {timeout: 30_000});
		await expect(page.getByText('Mock summary: Mock reply: Fast task')).toBeVisible({timeout: 30_000});
		await expect(cards(page).filter({hasText: 'Slow task'})).toHaveAttribute('data-status', 'running');
		await expect(page.getByTestId('sidebar-subagent')).toHaveCount(2);

		await expect(page.getByTestId('composer-stop')).toHaveCount(0);
		await cards(page).filter({hasText: 'Slow task'}).click();
		await page.getByTestId('composer-stop').click();
		await page.getByTestId('subagent-back').click();
		await expect(page).toHaveURL(new RegExp(chatId));
		await expect(cards(page).filter({hasText: 'Slow task'})).toHaveAttribute('data-status', 'cancelled', {timeout: 30_000});
		await expect(page.getByTestId('composer-send')).toBeVisible({timeout: 30_000});

		await page.reload();
		await expect(cards(page)).toHaveCount(2);
		await expect(cards(page).filter({hasText: 'Fast task'})).toHaveAttribute('data-status', 'done');
		await expect(page.getByTestId('subagent-result').first()).toBeVisible();
		await expect(cards(page).filter({hasText: 'Slow task'})).toHaveAttribute('data-status', 'cancelled');
		await expect(page.getByText('Mock summary: Mock reply: Fast task')).toBeVisible();
	});

	test('a finished subagent opens as its own chat and takes new messages', async ({page, api}) => {
		await page.goto(`/chats/${chatId}`);
		await cards(page).filter({hasText: 'Fast task'}).click();
		await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}/);
		const agentId = page.url().match(/chats\/([0-9a-f-]{36})/)![1]!;
		expect(agentId).not.toBe(chatId);
		await expect(page.getByTestId('subagent-back')).toBeVisible();
		await expect(page.getByTestId('sidebar-subagent')).toHaveCount(2);
		await expect(page.getByText('Mock reply: Fast task')).toBeVisible();
		await expect(page.getByTestId('message-action-regenerate')).toHaveCount(0);

		await send(page, 'One more thing');
		await expect(page.getByText('Mock reply: One more thing')).toBeVisible({timeout: 30_000});

		await page.getByTestId('subagent-back').click();
		await expect(page).toHaveURL(new RegExp(`/chats/${chatId}$`));

		await api.delete(`/api/v1/chats/${chatId}`);
		expect((await page.request.get(`/api/v1/chats/${agentId}`)).status()).toBe(404);
	});
});
