import type {Page} from '@playwright/test';
import {test, expect} from './support/fixtures';
import {createKeyViaApi, uniqueName, waitForLog} from './support/gateway';
import {MOCK_LLM_KEY, MOCK_LLM_URL} from './support/constants';
import {addProvider, continueTo, openProviderPage, routeCheckbox, saveProviderPage, startProvider} from './support/providers';

async function providerNamed(api: {get: (url: string) => Promise<any>}, name: string) {
	const providers: {id: string; name: string}[] = await api.get('/api/v1/admin/providers');
	const provider = providers.find(candidate => candidate.name === name);
	expect(provider, `provider ${name}`).toBeTruthy();
	return api.get(`/api/v1/admin/providers/${provider!.id}`);
}

test.describe('cloud providers', () => {
	test('the Vertex Gemini project path stays editable on the Endpoints step', async ({page}) => {
		await startProvider(page, 'vertex_gemini');
		await page.getByTestId('provider-cloud-project').fill('acme-project');
		await continueTo(page, 'endpoints');
		await page.getByTestId('provider-paths').click();
		const path = page.locator('[id="provider-path-/v1/interactions"]');
		await expect(path).toHaveValue('/v1/projects/acme-project/locations/global/interactions');
		await path.fill('/v1/projects/other/locations/global/interactions');
		await expect(path).toHaveValue('/v1/projects/other/locations/global/interactions');
	});

	test('the Azure template fills in an Azure-shaped provider for each deployment type', async ({page, t, api}) => {
		const name = uniqueName('Azure');
		await startProvider(page, 'azure');
		await page.locator('#provider-name').fill(name);
		await page.getByTestId('provider-cloud-host').fill('https://contoso.openai.azure.com/');
		await expect(page.locator('#base-url')).toHaveValue('https://contoso.openai.azure.com/openai');
		await expect(page.getByTestId('provider-kind')).toContainText(t('settings.providers.kind_OPENAI'));

		await page.getByTestId('provider-cloud-route').click();
		await page.getByRole('option', {name: t('settings.providers.cloud.route_claude')}).click();
		await expect(page.locator('#base-url')).toHaveValue('https://contoso.openai.azure.com/anthropic');
		await expect(page.getByTestId('provider-kind')).toContainText(t('settings.providers.kind_ANTHROPIC'));

		await page.getByTestId('provider-cloud-route').click();
		await page.getByRole('option', {name: t('settings.providers.cloud.route_responses')}).click();
		await page.locator('#api-key').fill('azure-e2e-key');
		await continueTo(page, 'models');
		await expect(page.getByTestId('provider-models-fixed')).toHaveAttribute('data-state', 'checked');
		await page.getByTestId('provider-model-id-0').fill('gpt-5-mini');
		await continueTo(page, 'costs');
		await page.getByTestId('provider-pricing-region').click();
		await page.getByTestId('provider-pricing-region-eu').click();
		await addProvider(page, t);

		const provider = await providerNamed(api, name);
		try {
			expect(provider).toMatchObject({kind: 'OPENAI', base_url: 'https://contoso.openai.azure.com/openai', has_api_key: true, vendor: null, google_auth: false, region: 'eu'});
			expect(provider.models).toEqual([{id: 'gpt-5-mini', alias: null, capabilities: [], input_modalities: [], output_modalities: []}]);
		} finally {
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
		}
	});

	test('the Bedrock Runtime template signs in with AWS access keys', async ({page, t}) => {
		await startProvider(page, 'bedrock');
		await page.locator('#provider-name').fill(uniqueName('Bedrock'));
		await page.getByTestId('provider-cloud-region').fill('eu-central-1');
		await expect(page.locator('#base-url')).toHaveValue('https://bedrock-runtime.eu-central-1.amazonaws.com');
		await expect(page.getByTestId('provider-kind')).toContainText(t('settings.providers.kind_BEDROCK'));
		await expect(page.locator('#api-key')).toBeVisible();

		await page.getByTestId('provider-aws-auth').click();
		await expect(page.locator('#api-key')).toHaveCount(0);
		await expect(page.getByTestId('provider-aws-region')).toHaveValue('eu-central-1');
		await page.getByTestId('provider-aws-key-id').fill('AKIAE2ETEST');
		await page.getByTestId('provider-aws-secret').fill('e2e-secret');

		const bodies: any[] = [];
		await page.route('**/api/v1/admin/providers**', async route => {
			const request = route.request();
			if (request.method() !== 'POST') return route.continue();
			bodies.push({url: request.url(), body: request.postDataJSON()});
			if (request.url().endsWith('/providers/test')) return route.fulfill({json: {success: true, models_found: 0, message: '', endpoint_checked: false}});
			return route.fulfill({status: 400, json: {code: 'invalid_request', message: 'stopped by e2e'}});
		});
		await continueTo(page, 'costs');
		await expect(page.getByTestId('provider-pricing-region')).toHaveCount(0);
		await continueTo(page, 'review');
		await page.getByTestId('provider-test').click();
		await expect.poll(() => bodies.length).toBe(1);
		await page.getByTestId('provider-save').click();
		await expect.poll(() => bodies.length).toBe(2);

		const aws = {region: 'eu-central-1', access_key_id: 'AKIAE2ETEST', secret_access_key: 'e2e-secret'};
		for (const {body} of bodies) {
			expect(body).toMatchObject({kind: 'BEDROCK', base_url: 'https://bedrock-runtime.eu-central-1.amazonaws.com', aws});
			expect(body.api_key).toBeUndefined();
		}
		expect(bodies[1].body.models).toBeNull();
	});

	test('Bedrock tests the current draft and requires a key when replacing AWS credentials', async ({page, t, api}) => {
		await startProvider(page, 'bedrock');
		await page.locator('#provider-name').fill(uniqueName('Bedrock'));
		await page.getByTestId('provider-aws-auth').click();
		await page.getByTestId('provider-aws-key-id').fill('AKIAE2ETEST');
		await page.getByTestId('provider-aws-secret').fill('e2e-secret');
		await continueTo(page, 'models');
		await page.getByTestId('provider-models-fixed').click();
		await page.getByTestId('provider-model-id-0').fill('amazon.nova-lite-v1:0');
		const id = await addProvider(page, t);
		try {
			await openProviderPage(page, id);
			await expect(page.getByTestId('provider-aws-stored')).toContainText('eu-west-1');
			await expect(page.getByTestId('provider-aws-secret')).toHaveValue('');
			const check = page.getByTestId('provider-test');
			await expect(check).toBeEnabled();
			const url = page.locator('#base-url');
			const original = await url.inputValue();
			await url.fill(`${original}/other`);
			await expect(check).toBeDisabled();
			await url.fill(original);
			await expect(check).toBeEnabled();
			await page.getByTestId('provider-tab-models').click();
			await page.getByTestId('provider-model-id-0').fill('amazon.nova-pro-v1:0');
			await expect(check).toBeDisabled();
			await page.getByTestId('provider-tab-connection').click();
			await page.getByTestId('provider-auth-key').click();
			await expect(check).toBeDisabled();
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByText(t('settings.providers.save_error')).first()).toBeVisible();
			await expect(page.getByTestId('settings-save-bar')).toBeVisible();
			await page.locator('#api-key').fill('bedrock-e2e-key');
			await expect(check).toBeEnabled();
			await saveProviderPage(page, t);
			await expect(page.getByTestId('settings-save-bar')).toBeHidden();
			expect(await api.get(`/api/v1/admin/providers/${id}`)).toMatchObject({aws: null, has_api_key: true});
		} finally {
			await api.delete(`/api/v1/admin/providers/${id}`);
		}
	});

	test('a fixed model list replaces discovery and sends the upstream ID behind its name', async ({page, t, api, seed}) => {
		const name = uniqueName('Fixed');
		await startProvider(page, 'custom');
		await page.locator('#provider-name').fill(name);
		await page.locator('#base-url').fill(`${MOCK_LLM_URL}/media`);
		await page.locator('#api-key').fill(MOCK_LLM_KEY);
		await page.getByTestId('provider-vendor').click();
		await page.getByTestId('provider-vendor-search').fill('amazon-bed');
		await expect(page.getByTestId('provider-vendor-option-amazon-bedrock')).toBeVisible();
		await page.getByTestId('provider-vendor-search').fill('house-vendor');
		await page.getByTestId('provider-vendor-custom').click();
		await expect(page.getByTestId('provider-vendor')).toContainText('house-vendor');
		await expect(page.getByTestId('provider-vendor-status')).toContainText('house-vendor');
		await continueTo(page, 'endpoints');
		await routeCheckbox(page, 'embeddings').click();
		await continueTo(page, 'models');
		await page.getByTestId('provider-models-fixed').click();
		await page.getByTestId('provider-model-id-0').fill('mock-embed');
		await page.getByTestId('provider-model-alias-0').fill('house-embed');
		await page.getByTestId('provider-model-features-0').click();
		await page.getByRole('menuitemcheckbox', {name: 'EMBEDDINGS'}).first().click();
		await page.getByRole('menuitemcheckbox', {name: 'EMBEDDINGS'}).last().click();
		await page.keyboard.press('Escape');
		await continueTo(page, 'review');
		await page.getByTestId('provider-test').click();
		await expect(page.getByText(t('settings.providers.test_fixed', {count: 1})).first()).toBeVisible();
		await addProvider(page, t);

		const provider = await providerNamed(api, name);
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('fixed-key'));
		try {
			expect(provider.vendor).toBe('house-vendor');
			expect(provider.models).toEqual([{id: 'mock-embed', alias: 'house-embed', capabilities: ['EMBEDDINGS'], input_modalities: [], output_modalities: ['EMBEDDINGS']}]);
			const synced: {model_id: string}[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
			expect(synced.map(model => model.model_id)).toEqual([expect.stringMatching(/\/house-embed$/)]);

			const response = await page.request.post('/openai/v1/embeddings', {
				headers: {authorization: `Bearer ${key.token}`},
				data: {model: synced[0].model_id, input: ['fixed models']},
				failOnStatusCode: false,
			});
			expect(response.status(), await response.text()).toBe(200);
			await waitForLog(api, key.id, response.headers()['x-request-id']);
		} finally {
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
		}
	});

	test('Google credentials replace the API key and only go to Google Cloud hosts', async ({page, t, api}) => {
		const name = uniqueName('Vertex open');
		await startProvider(page, 'vertex_open');
		await page.locator('#provider-name').fill(name);
		await page.getByTestId('provider-cloud-project').fill('e2e-project');
		await expect(page.locator('#base-url')).toHaveValue('https://aiplatform.googleapis.com');
		await page.getByTestId('provider-cloud-location').fill('europe-west4');
		await expect(page.locator('#base-url')).toHaveValue('https://europe-west4-aiplatform.googleapis.com');
		await expect(page.getByTestId('provider-google-auth')).toHaveAttribute('data-state', 'checked');
		await expect(page.locator('#api-key')).toHaveCount(0);
		await continueTo(page, 'endpoints');
		await page.getByTestId('provider-paths').click();
		await expect(page.getByTestId('provider-path-chat')).toHaveValue('/v1/projects/e2e-project/locations/europe-west4/endpoints/openapi/chat/completions');
		await continueTo(page, 'models');
		await page.getByTestId('provider-model-id-0').fill('zai-org/glm-5.2-maas');
		await page.getByTestId('provider-model-alias-0').fill('glm');
		await continueTo(page, 'costs');
		await expect(page.getByTestId('provider-pricing-region')).toHaveCount(0);
		await addProvider(page, t);

		const provider = await providerNamed(api, name);
		try {
			expect(provider).toMatchObject({kind: 'OPENAI_COMPAT', google_auth: true, has_api_key: false, region: null});
			await expect(api.put(`/api/v1/admin/providers/${provider.id}`, {base_url: 'https://evil.example'})).rejects.toThrow(/-> 4\d\d/);
			await expect(api.put(`/api/v1/admin/providers/${provider.id}`, {api_key: 'leak'})).rejects.toThrow(/-> 4\d\d/);
			await expect(
				api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('Evil'), base_url: 'https://evil.example', google_auth: true}),
			).rejects.toThrow(/-> 4\d\d/);
		} finally {
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
		}
	});
});
