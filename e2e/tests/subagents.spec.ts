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

async function openAgent(page: Page, task: string) {
	const card = cards(page).filter({hasText: task});
	await card.getByRole('button').first().click();
	await card.getByTestId('activity-open-chat').click();
}

async function pickStyle(api: Api, style: 'log' | 'thread' | 'inspector') {
	await api.patch('/api/v1/users/@me/preferences', {chat_style: style});
}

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
		await openAgent(page, 'Slow task');
		await page.getByTestId('composer-stop').click();
		await page.getByTestId('subagent-back').click();
		await expect(page).toHaveURL(new RegExp(chatId));
		await expect(page.getByTestId('composer-send')).toBeVisible({timeout: 30_000});

		const titles = await page.getByTestId('reasoning-toggle').allInnerTexts();
		await page.reload();
		await expect(page.getByText('Mock summary: Mock reply: Fast task')).toBeVisible();
		await expect(page.getByTestId('reasoning-toggle')).toHaveText(titles);
		await expect(cards(page)).toHaveCount(0);
		await page.getByTestId('reasoning-toggle').first().click();
		await expect(cards(page)).toHaveCount(2);
		await expect(cards(page).filter({hasText: 'Fast task'})).toHaveAttribute('data-status', 'done');
		await expect(cards(page).filter({hasText: 'Slow task'})).toHaveAttribute('data-status', 'stopped');
	});

	test('the timeline shows every step at once, the side panel only when asked', async ({page, api, t}) => {
		try {
			await pickStyle(api, 'thread');
			await page.goto(`/chats/${chatId}`);
			await expect(cards(page)).toHaveCount(2);
			const question = page.locator('[data-testid="message"][data-role="user"]').first();
			const row = (await question.boundingBox())!;
			const bubble = (await question.getByTestId('user-bubble').boundingBox())!;
			expect(bubble.x + bubble.width).toBeCloseTo(row.x + row.width, 0);
			expect(bubble.x).toBeGreaterThan(row.x + row.width / 2);

			await pickStyle(api, 'inspector');
			await page.reload();
			const toggle = page.getByTestId('reasoning-toggle').first();
			const panel = page.getByTestId('chat-inspector');
			await expect(toggle).toBeVisible();
			await expect(panel).toBeHidden();
			await toggle.click();
			await expect(panel.getByTestId('subagent-card')).toHaveCount(2);
			await panel.getByRole('button', {name: t('chat.activity.close')}).click();
			await expect(panel).toBeHidden();
			await expect(toggle).toBeFocused();
			await toggle.click();
			await page.keyboard.press('Escape');
			await expect(panel).toBeHidden();
		} finally {
			await pickStyle(api, 'log');
		}
	});

	test('a subagent that ran twice keeps the result of each run', async ({page, api}) => {
		const chat = await api.get(`/api/v1/chats/${chatId}`);
		const answer = chat.messages.find((message: {role: string}) => message.role === 'assistant');
		const agent = {agent_id: chat.subagents[0].id, agent: 'Twice'};
		const call = (id: string, name: string) => ({type: 'tool_call', id, name, arguments: {}});
		const run = (id: string, input: object) => ({tool_call_id: id, tool_name: `tool_${id}`, input_args: input, output: agent, error: null, execution_ms: 5});
		answer.content_parts = [
			{type: 'text', text: 'Before any work.'},
			call('first', 'spawn_agent'),
			{type: 'agent_result', ...agent, status: 'done', result: 'First result'},
			call('second', 'message_agent'),
			{type: 'agent_result', ...agent, status: 'failed', result: 'Second result'},
			{type: 'text', text: 'All done.'},
		];
		answer.tool_calls = [run('first', {task: 'First task'}), run('second', {...agent, message: 'Second task'})];
		await page.route(`**/api/v1/chats/${chatId}`, route => route.fulfill({json: chat}));

		await page.goto(`/chats/${chatId}`);
		await expect(page.getByText('Before any work.')).toBeVisible();
		await page.getByTestId('reasoning-toggle').first().click();
		await expect(cards(page)).toHaveCount(2);
		for (const [index, status, result] of [[0, 'done', 'First result'], [1, 'failed', 'Second result']] as const) {
			await expect(cards(page).nth(index)).toHaveAttribute('data-status', status);
			await cards(page).nth(index).getByRole('button').first().click();
			await expect(cards(page).nth(index).getByTestId('subagent-card-result')).toHaveText(result);
		}
	});

	test('a finished subagent opens as its own chat and takes new messages', async ({page, api}) => {
		await page.goto(`/chats/${chatId}`);
		await page.getByTestId('reasoning-toggle').first().click();
		await openAgent(page, 'Fast task');
		await expect(page).not.toHaveURL(new RegExp(chatId));
		const agentId = page.url().match(/chats\/([0-9a-f-]{36})/)![1]!;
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
