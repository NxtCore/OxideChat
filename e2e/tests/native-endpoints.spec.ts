import type {Page} from '@playwright/test';
import {test, expect} from './support/fixtures';
import {createKeyViaApi, uniqueName, waitForLog} from './support/gateway';
import {LLM, MOCK_LLM_KEY, MOCK_LLM_URL} from './support/constants';
import {openProviderPage, routeCheckbox, saveProviderPage} from './support/providers';
import {KIND_CHAT_PROTOCOL} from '../../frontend/types/generated/protocols';

const own = KIND_CHAT_PROTOCOL[LLM.kind]!;
const extra = own === 'messages' ? 'chat' : 'messages';

test.describe('native endpoints', () => {
	test.afterEach(async ({api, seed}) => {
		await api.put(`/api/v1/admin/providers/${seed.providerId}`, {protocols: []});
	});

	test('a provider lists the chat APIs it serves natively on its page, with its own as the default', async ({page, t, api, seed}) => {
		const provider = await api.get(`/api/v1/admin/providers/${seed.providerId}`);
		await openProviderPage(page, seed.providerId, 'endpoints');
		await expect(page.getByTestId(`provider-protocol-${own}`)).toContainText(t('settings.providers.setup.chat_default'));
		await expect(page.getByTestId(`provider-protocol-${own}`)).toHaveAttribute('data-disabled', '');
		await expect(page.getByTestId(`provider-protocol-${extra}`)).toContainText(`${provider.base_url}/v1/`);
		await routeCheckbox(page, extra).click();
		await expect(routeCheckbox(page, extra)).toHaveAttribute('data-state', 'checked');

		await saveProviderPage(page, t);
		expect((await api.get(`/api/v1/admin/providers/${seed.providerId}`)).protocols).toEqual([extra]);
	});

	test('a provider is reached under its custom paths', async ({page, t, api}) => {
		const provider = await api.post('/api/v1/admin/providers', {
			kind: 'OPENAI_COMPAT',
			name: uniqueName('Custom paths'),
			base_url: MOCK_LLM_URL,
			api_key: MOCK_LLM_KEY,
			protocols: ['systemone'],
			paths: {'/v1/models': '/systemone/v1/models'},
		});
		try {
			const sync = await api.post(`/api/v1/admin/providers/${provider.id}/sync`);
			expect(sync.success, JSON.stringify(sync)).toBe(true);
			const synced: {model_id: string}[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
			expect(synced.some(model => model.model_id.endsWith('/mock-jev'))).toBe(true);

			await openProviderPage(page, provider.id, 'endpoints');
			await page.getByTestId('provider-paths').click();
			await expect(page.getByTestId('provider-path-models')).toHaveValue('/systemone/v1/models');
			await page.getByTestId('provider-path-systemone').fill('/systemone/v1/systemone');
			await page.getByTestId('provider-paths').click();
			await expect(page.getByTestId('provider-protocol-systemone')).toContainText(`${MOCK_LLM_URL}/systemone/v1/systemone`);

			await saveProviderPage(page, t);
			expect((await api.get(`/api/v1/admin/providers/${provider.id}`)).paths).toEqual({'/v1/models': '/systemone/v1/models', '/v1/systemone': '/systemone/v1/systemone'});
		} finally {
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
		}
	});

	test('developer models show which endpoints are passed through and which are converted', async ({page, t, api, seed}) => {
		await createKeyViaApi(api, seed.teamId, uniqueName('routes-key'));
		await api.put(`/api/v1/admin/providers/${seed.providerId}`, {protocols: [extra]});
		await page.goto('/developer/models');
		const row = page.getByTestId(`model-row-${seed.model.publicId}`);
		await expect(row).toBeVisible();

		const native = row.getByTestId('model-routes-native');
		await expect(native).toHaveAttribute('aria-label', new RegExp(t('developer.models.routes_native')));
		await expect(native).toHaveAttribute('aria-label', extra === 'messages' ? /\/anthropic\/v1\/messages/ : /\/openai\/v1\/chat\/completions/);
		await expect(native).toHaveAttribute('tabindex', '0');
		await native.hover();
		await expect(page.getByText(t('developer.models.routes_native'), {exact: true}).first()).toBeVisible();
		await expect(row.getByTestId('model-routes-converted')).toHaveAttribute('aria-label', new RegExp(t(`developer.protocol.${own}`)));

		const third = ['chat', 'responses', 'messages'].find(protocol => protocol !== own && protocol !== extra)!;
		await page.getByTestId('model-native-filter').click();
		await page.getByRole('option', {name: t('developer.models.native_filter').replace('{protocol}', t(`developer.protocol.${extra}`))}).click();
		await expect(row).toBeVisible();
		await page.getByTestId('model-native-filter').click();
		await page.getByRole('option', {name: t('developer.models.native_filter').replace('{protocol}', t(`developer.protocol.${third}`))}).click();
		await expect(row).toHaveCount(0);
	});

	test('an OpenAI-compatible provider serves embeddings only once it lists them', async ({page, t, api, seed}) => {
		const provider = await api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('Opt-in embed'), base_url: `${MOCK_LLM_URL}/media`, api_key: MOCK_LLM_KEY});
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('opt-in-key'));
		try {
			expect((await api.post(`/api/v1/admin/providers/${provider.id}/sync`)).success).toBe(true);
			const synced: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
			const model = synced.find(candidate => candidate.model_id.endsWith('/mock-embed'))!;
			await api.patch(`/api/v1/admin/models/${model.id}`, {output_modalities: ['EMBEDDINGS']});
			const embed = () => page.request.post('/openai/v1/embeddings', {headers: {authorization: `Bearer ${key.token}`}, data: {model: model.model_id, input: 'oxide'}, failOnStatusCode: false});

			expect((await embed()).status()).toBe(400);
			await page.goto('/developer/models');
			await page.getByTestId('model-search').fill(model.model_id);
			await expect(page.getByTestId(`model-row-${model.model_id}`)).toBeVisible();
			await expect(page.getByTestId(`model-row-${model.model_id}`).getByTestId('model-routes-native')).toHaveCount(0);

			await openProviderPage(page, provider.id, 'endpoints');
			await expect(page.getByTestId('provider-protocol-chat')).toHaveAttribute('data-disabled', '');
			await expect(page.getByTestId('provider-protocol-embeddings')).toContainText(`${MOCK_LLM_URL}/media/v1/embeddings`);
			await routeCheckbox(page, 'embeddings').click();
			await saveProviderPage(page, t);

			const response = await embed();
			expect(response.status(), await response.text()).toBe(200);
			await page.goto('/developer/models');
			await expect(page.getByTestId(`model-row-${model.model_id}`).getByTestId('model-routes-native')).toHaveAttribute('aria-label', /\/openai\/v1\/embeddings/);
		} finally {
			await api.post(`/api/v1/developer/keys/${key.id}/revoke`);
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
		}
	});

	test('an Anthropic Messages request reaches a router that speaks Messages natively', async ({page, api, seed}) => {
		test.skip(LLM.isMock || LLM.kind !== 'OPENROUTER', 'needs a real router that serves Anthropic Messages');
		await api.put(`/api/v1/admin/providers/${seed.providerId}`, {protocols: ['messages']});
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('native-messages'));
		try {
			const response = await page.request.post('/anthropic/v1/messages', {
				headers: {'x-api-key': key.token, 'anthropic-version': '2023-06-01'},
				data: {model: seed.model.publicId, max_tokens: 20, messages: [{role: 'user', content: 'Say hi'}]},
				failOnStatusCode: false,
			});
			expect(response.status(), await response.text()).toBe(200);
			expect((await response.json()).type).toBe('message');
			const log = await waitForLog(api, key.id, response.headers()['x-request-id']);
			expect(Number(log.input_tokens)).toBeGreaterThan(0);
		} finally {
			await api.post(`/api/v1/developer/keys/${key.id}/revoke`);
		}
	});
});
