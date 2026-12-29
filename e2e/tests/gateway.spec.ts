import {test, expect} from './support/fixtures';
import {expectedCost, formatMoney} from './support/cost';
import {chatCompletion, createKeyInUi, createKeyViaApi, keyIdByName, uniqueName, waitForLog} from './support/gateway';
import {createSyncedProvider} from './support/providers';
import {LLM, MOCK_LLM_KEY, MOCK_LLM_URL} from './support/constants';

const PROMPT = 'Reply with the single word: pong';

function usageOf(body: any) {
	return {
		input: body.usage.prompt_tokens as number,
		output: body.usage.completion_tokens as number,
		reasoning: (body.usage.completion_tokens_details?.reasoning_tokens ?? 0) as number,
	};
}

function lastUsageChunk(sse: string) {
	const chunks = sse
		.split('\n')
		.filter(line => line.startsWith('data: ') && line !== 'data: [DONE]')
		.map(line => JSON.parse(line.slice(6)));
	return chunks.reverse().find(chunk => chunk.usage);
}

test.describe('gateway: token counting', () => {
	test('both APIs count with the provider\'s counter, without a log row or a cost', async ({page, t, api, seed}) => {
		const provider = await api.post('/api/v1/admin/providers', {kind: 'OPENAI', name: uniqueName('Counting'), base_url: `${MOCK_LLM_URL}/counting`, api_key: MOCK_LLM_KEY});
		const uncounted = await api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('Uncounted'), base_url: `${MOCK_LLM_URL}/counting`, api_key: MOCK_LLM_KEY});
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('counting-key'));
		try {
			const modelOf = async (id: string): Promise<string> => {
				expect((await api.post(`/api/v1/admin/providers/${id}/sync`)).success).toBe(true);
				return (await api.get(`/api/v1/admin/providers/${id}/models`))[0].model_id;
			};
			const [model, plain] = [await modelOf(provider.id), await modelOf(uncounted.id)];
			const post = (path: string, data: unknown) => page.request.post(path, {headers: {authorization: `Bearer ${key.token}`}, data, failOnStatusCode: false});

			const responses = await post('/openai/v1/responses/input_tokens', {model, input: 'How long is this?', instructions: 'Be brief.'});
			expect(responses.status(), await responses.text()).toBe(200);
			expect(await responses.json()).toEqual({object: 'response.input_tokens', input_tokens: 3});
			expect(responses.headers()['x-oxide-model']).toBe(model);

			const messages = {messages: [{role: 'user', content: 'How long is this?'}]};
			const anthropic = await post('/anthropic/v1/messages/count_tokens', {model, ...messages});
			expect(anthropic.status(), await anthropic.text()).toBe(200);
			expect((await anthropic.json()).input_tokens).toBeGreaterThan(0);

			const refused = await post('/anthropic/v1/messages/count_tokens', {model: plain, ...messages});
			expect(refused.status()).toBe(400);
			expect((await refused.json()).error.type).toBe('invalid_request_error');

			const logs = await api.get(`/api/v1/developer/request-logs?api_key_id=${key.id}`);
			expect(logs.items).toEqual([]);

			await page.goto('/developer/endpoints');
			await expect(page.getByTestId('gateway-route-responses-input_tokens')).toContainText(t('developer.endpoints.count_tokens'));
			await expect(page.getByTestId('gateway-route-anthropic-messages-count_tokens')).toContainText(t('developer.endpoints.count_tokens'));
		} finally {
			await api.post(`/api/v1/developer/keys/${key.id}/revoke`);
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
			await api.delete(`/api/v1/admin/providers/${uncounted.id}`);
		}
	});
});

test.describe('gateway: stored responses and conversations', () => {
	test('a background response is billed once it finished, and stored objects can be read and deleted', async ({page, t, api, seed}) => {
		const provider = await api.post('/api/v1/admin/providers', {kind: 'OPENAI', name: uniqueName('Stored'), base_url: `${MOCK_LLM_URL}/stored`, api_key: MOCK_LLM_KEY});
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('stored-key'));
		try {
			expect((await api.post(`/api/v1/admin/providers/${provider.id}/sync`)).success).toBe(true);
			const [model] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
			await api.put(`/api/v1/admin/models/${model.id}/pricing`, {pricing: {input: 10, output: 20, tiers: []}});
			const headers = {authorization: `Bearer ${key.token}`, 'x-oxide-provider': provider.name};
			const call = (method: string, path: string, data?: unknown) => page.request.fetch(`/openai/v1${path}`, {method, headers, data, failOnStatusCode: false});

			const queued = await call('POST', '/responses', {model: model.model_id, input: 'ping', background: true});
			expect(queued.status(), await queued.text()).toBe(200);
			const {id, status} = await queued.json();
			expect(status).toBe('queued');
			const log = await waitForLog(api, key.id, queued.headers()['x-request-id']);
			expect([log.request_type, log.status, Number(log.input_tokens), Number(log.output_tokens)]).toEqual(['gateway.responses', 'success', 100, 50]);
			expect(Number(log.cost_total)).toBeCloseTo((100 * 10 + 50 * 20) / 1e6, 9);

			const read = await call('GET', `/responses/${id}`);
			expect((await read.json()).status).toBe('completed');
			expect((await (await call('GET', `/responses/${id}/input_items`)).json()).data).toHaveLength(1);
			expect((await call('DELETE', `/responses/${id}`)).status()).toBe(200);
			expect((await call('GET', `/responses/${id}`)).status()).toBe(404);

			const conversation = await call('POST', '/conversations', {metadata: {topic: 'e2e'}});
			expect(conversation.status(), await conversation.text()).toBe(200);
			const conversationId = (await conversation.json()).id;
			expect((await (await call('GET', `/conversations/${conversationId}`)).json()).metadata).toEqual({topic: 'e2e'});
			expect((await call('DELETE', `/conversations/${conversationId}`)).status()).toBe(200);

			const logs = await api.get(`/api/v1/developer/request-logs?api_key_id=${key.id}`);
			expect(logs.items).toHaveLength(1);
			await page.goto('/developer/endpoints');
			await expect(page.getByTestId('gateway-route-conversations')).toContainText(t('developer.endpoints.conversations'));
		} finally {
			await api.post(`/api/v1/developer/keys/${key.id}/revoke`);
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
		}
	});
});

test.describe('OpenAI gateway: usage, cost and logs', () => {
	test('a request with a UI-created key is logged with the provider-reported tokens and matching cost', async ({page, t, api, seed}) => {
		const name = uniqueName('ui-key');
		const token = await createKeyInUi(page, t, name);
		const keyId = await keyIdByName(api, name);

		const models = await page.request.get('/openai/v1/models', {headers: {authorization: `Bearer ${token}`}});
		expect(models.ok()).toBe(true);
		expect((await models.json()).data.map((model: {id: string}) => model.id)).toContain(seed.model.publicId);

		const response = await chatCompletion(page.request, token, {model: seed.model.publicId, messages: [{role: 'user', content: PROMPT}], max_tokens: 20});
		expect(response.status(), await response.text()).toBe(200);
		const body = await response.json();
		expect(body.choices[0].message.content.trim().length).toBeGreaterThan(0);
		const usage = usageOf(body);
		expect(usage.input).toBeGreaterThan(0);
		expect(usage.output).toBeGreaterThan(0);

		const requestId = response.headers()['x-request-id'];
		expect(requestId).toBeTruthy();

		const log = await waitForLog(api, keyId, requestId);
		expect(log.status).toBe('success');
		expect(log.input_tokens).toBe(usage.input);
		expect(log.output_tokens).toBe(usage.output);
		expect(log.reasoning_tokens ?? 0).toBe(usage.reasoning);
		expect(Number(log.cost_total)).toBeGreaterThan(0);
		expect(Number(log.cost_total)).toBeCloseTo(expectedCost(seed.pricing, usage), 9);
		expect(log.streaming).toBe(false);
		expect(log.time_to_first_token_ms).toBeNull();
		expect(log.latency_ms).toBeGreaterThan(0);

		await page.goto('/developer/logs');
		const row = page.locator('tbody tr').filter({hasText: requestId.slice(0, 8)});
		await expect(row).toHaveCount(1);
		await expect(row).toContainText(seed.model.publicId);
		await expect(row).toContainText(name);
		await expect(row).toContainText(`${usage.input.toLocaleString('en-US')} / ${usage.output.toLocaleString('en-US')}`);
		await expect(row).toContainText(formatMoney(Number(log.cost_total)));
	});

	test('streaming requests record usage from the final chunk and time to first token', async ({page, api, seed}) => {
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('stream-key'));
		const response = await chatCompletion(page.request, key.token, {
			model: seed.model.publicId,
			messages: [{role: 'user', content: PROMPT}],
			max_tokens: 20,
			stream: true,
			stream_options: {include_usage: true},
		});
		expect(response.status()).toBe(200);
		const sse = await response.text();
		expect(sse).toContain('data: [DONE]');
		const usageChunk = lastUsageChunk(sse);
		expect(usageChunk, 'a usage chunk in the stream').toBeTruthy();
		const usage = usageOf(usageChunk);

		const log = await waitForLog(api, key.id, response.headers()['x-request-id']);
		expect(log.streaming).toBe(true);
		expect(log.status).toBe('success');
		expect(log.time_to_first_token_ms).not.toBeNull();
		expect(log.time_to_first_token_ms).toBeLessThanOrEqual(log.latency_ms);
		expect(log.input_tokens).toBe(usage.input);
		expect(log.output_tokens).toBe(usage.output);
		expect(Number(log.cost_total)).toBeCloseTo(expectedCost(seed.pricing, usage), 9);
	});

	test('requests the provider rejects are logged as upstream errors without cost', async ({page, t, api, seed}) => {
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('error-key'));
		const response = await chatCompletion(page.request, key.token, {model: seed.model.publicId, max_tokens: 5, temperature: 99});
		expect(response.status(), await response.text()).toBe(400);

		const log = await waitForLog(api, key.id, response.headers()['x-request-id']);
		expect(log.status).toBe('error');
		expect(log.status_code).toBe(400);
		expect(log.error_category).toBe('upstream');
		expect(Number(log.cost_total)).toBe(0);

		await page.goto('/developer/logs');
		const row = page.locator('tbody tr').filter({hasText: log.request_id.slice(0, 8)});
		await expect(row).toContainText(t('developer.logs.category_upstream'));
	});

	test('provider changes in admin settings apply to the next request', async ({page, api, seed}) => {
		const name = uniqueName('Editable');
		const {providerId, model} = await createSyncedProvider(api, name);
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('edit-key'));
		const request = () => chatCompletion(page.request, key.token, {model: model.publicId, messages: [{role: 'user', content: PROMPT}], max_tokens: 20});
		try {
			expect((await request()).status(), 'freshly created provider').toBe(200);

			await api.put(`/api/v1/admin/providers/${providerId}`, {is_enabled: false});
			expect((await request()).status(), 'disabled provider').toBeGreaterThanOrEqual(400);

			await api.put(`/api/v1/admin/providers/${providerId}`, {is_enabled: true});
			expect((await request()).status(), 're-enabled provider').toBe(200);

			await api.put(`/api/v1/admin/providers/${providerId}`, {api_key: 'invalid-e2e-key'});
			const badKey = await request();
			expect(badKey.status(), 'provider whose API key was changed to an invalid one').toBeGreaterThanOrEqual(400);
			const log = await waitForLog(api, key.id, badKey.headers()['x-request-id']);
			expect(log.status).toBe('error');
			expect(Number(log.cost_total)).toBe(0);

			await api.put(`/api/v1/admin/providers/${providerId}`, {api_key: LLM.apiKey});
			expect((await request()).status(), 'provider with the valid key restored').toBe(200);
		} finally {
			await api.delete(`/api/v1/admin/providers/${providerId}`);
		}
		expect((await request()).status(), 'deleted provider').toBeGreaterThanOrEqual(400);
	});

	test('key spend equals the sum of logged request costs', async ({page, t, api, seed}) => {
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('budget-key'));
		await api.put(`/api/v1/developer/keys/${key.id}/budget`, {amount: 1, interval: 'daily', on_exceed: 'block'});

		let total = 0;
		for (let i = 0; i < 2; i++) {
			const ok = await chatCompletion(page.request, key.token, {model: seed.model.publicId, messages: [{role: 'user', content: PROMPT}], max_tokens: 20});
			expect(ok.status(), await ok.text()).toBe(200);
			const log = await waitForLog(api, key.id, ok.headers()['x-request-id']);
			total += Number(log.cost_total);
		}
		expect(total).toBeGreaterThan(0);

		await expect.poll(async () => Number((await api.get(`/api/v1/developer/keys/${key.id}/budget`)).spent), {timeout: 15_000}).toBeCloseTo(total, 9);

		await page.goto('/developer/keys');
		await page.getByTestId(`key-${key.name}`).getByRole('button', {name: t('developer.keys.budget')}).click();
		await expect(page.getByTestId('budget-status')).toContainText(`${formatMoney(total)} / ${formatMoney(1)}`);
	});

	test('an exhausted blocking budget rejects the next request', async ({page, t, api, seed}) => {
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('exhausted-key'));
		const first = await chatCompletion(page.request, key.token, {model: seed.model.publicId, messages: [{role: 'user', content: PROMPT}], max_tokens: 20});
		expect(first.status()).toBe(200);
		const firstLog = await waitForLog(api, key.id, first.headers()['x-request-id']);

		await api.put(`/api/v1/developer/keys/${key.id}/budget`, {amount: Number(firstLog.cost_total), interval: 'daily', on_exceed: 'block'});
		await expect.poll(async () => (await api.get(`/api/v1/developer/keys/${key.id}/budget`)).exhausted, {timeout: 15_000}).toBe(true);

		const blocked = await chatCompletion(page.request, key.token, {model: seed.model.publicId, messages: [{role: 'user', content: PROMPT}], max_tokens: 20});
		expect(blocked.status()).toBe(429);
		const blockedLog = await waitForLog(api, key.id, blocked.headers()['x-request-id']);
		expect(blockedLog.error_category).toBe('budget');
		expect(Number(blockedLog.cost_total)).toBe(0);

		await page.goto('/developer/keys');
		await page.getByTestId(`key-${key.name}`).getByRole('button', {name: t('developer.keys.budget')}).click();
		await expect(page.getByTestId('budget-status')).toContainText(t('developer.budget.exhausted'));
	});

	test('revoked keys are rejected', async ({page, t, api, seed}) => {
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('revoke-key'));
		await page.goto('/developer/keys');
		await page.getByTestId(`key-${key.name}`).getByRole('button', {name: t('developer.keys.revoke')}).click();
		await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', {name: t('developer.keys.revoke')}).click();
		await expect(page.getByTestId(`key-${key.name}`).getByRole('button', {name: t('developer.keys.revoke')})).toHaveCount(0);

		const response = await chatCompletion(page.request, key.token, {model: seed.model.publicId});
		expect(response.status()).toBe(401);
	});
});

test.describe('Anthropic gateway: Claude Code clients', () => {
	test('messages authenticate with x-api-key and are billed and logged like chat', async ({page, api, seed}) => {
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('anthropic-key'));
		const headers = {'x-api-key': key.token, 'anthropic-version': '2023-06-01'};

		const models = await page.request.get('/anthropic/v1/models', {headers});
		expect(models.status(), await models.text()).toBe(200);
		expect((await models.json()).data.map((model: {id: string}) => model.id)).toContain(seed.model.publicId);

		const message = {model: seed.model.publicId, max_tokens: 20, messages: [{role: 'user', content: PROMPT}]};
		const response = await page.request.post('/anthropic/v1/messages', {headers, data: message, failOnStatusCode: false});
		expect(response.status(), await response.text()).toBe(200);
		const body = await response.json();
		expect(body.type).toBe('message');
		expect(body.content[0].text.trim().length).toBeGreaterThan(0);
		const log = await waitForLog(api, key.id, response.headers()['x-request-id']);
		expect(log.status).toBe('success');
		expect(log.request_type).toBe('gateway.messages');
		expect(log.input_tokens).toBe(body.usage.input_tokens);
		expect(log.output_tokens).toBe(body.usage.output_tokens);
		expect(Number(log.cost_total)).toBeGreaterThan(0);

		const stream = await page.request.post('/anthropic/v1/messages', {headers, data: {...message, stream: true}, failOnStatusCode: false});
		expect(stream.status()).toBe(200);
		const sse = await stream.text();
		expect(sse).toContain('event: message_start');
		expect(sse).toContain('event: message_stop');
		const streamed = await waitForLog(api, key.id, stream.headers()['x-request-id']);
		expect(streamed.streaming).toBe(true);
		expect(streamed.status).toBe('success');

		const missing = await page.request.post('/anthropic/v1/messages', {headers: {'anthropic-version': '2023-06-01'}, data: message, failOnStatusCode: false});
		expect(missing.status()).toBe(401);
		expect((await missing.json()).error.type).toBe('authentication_error');
	});
});
