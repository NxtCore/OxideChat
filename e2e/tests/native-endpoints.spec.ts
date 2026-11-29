import type {Page} from '@playwright/test';
import {test, expect} from './support/fixtures';
import {createKeyViaApi, uniqueName, waitForLog} from './support/gateway';
import {LLM} from './support/constants';

const OWN_PROTOCOL: Record<string, string> = {OPENAI: 'responses', OPENROUTER: 'responses', CORTECS: 'responses', OPENAI_COMPAT: 'chat', MISTRAL: 'responses', ANTHROPIC: 'messages'};
const own = OWN_PROTOCOL[LLM.kind];
const extra = own === 'messages' ? 'chat' : 'messages';

async function openProvider(page: Page, t: (key: string) => string, providerName: string) {
	await page.goto('/settings/providers');
	await expect(page.getByText(t('settings.providers.configured'), {exact: true}).first()).toBeVisible();
	const card = page
		.locator('div')
		.filter({has: page.getByRole('heading', {name: providerName, exact: true})})
		.filter({has: page.locator('.lucide-settings-2')})
		.last();
	await card.getByRole('button').filter({has: page.locator('.lucide-settings-2')}).click();
	await expect(page.getByTestId('provider-protocols')).toBeVisible();
}

test.describe('native endpoints', () => {
	test.afterEach(async ({api, seed}) => {
		await api.put(`/api/v1/admin/providers/${seed.providerId}`, {protocols: []});
	});

	test('a provider lists the protocols it serves natively from its dialog', async ({page, t, api, seed}) => {
		const provider = await api.get(`/api/v1/admin/providers/${seed.providerId}`);
		await openProvider(page, t, provider.name);
		await expect(page.getByTestId('provider-protocols')).toContainText(t(`developer.protocol.${own}`));

		await page.getByTestId('provider-protocols').click();
		await expect(page.getByTestId(`provider-protocol-${own}`)).toHaveAttribute('data-disabled', '');
		await expect(page.getByTestId(`provider-protocol-${extra}`)).toContainText(`${provider.base_url}/v1/`);
		await page.getByTestId(`provider-protocol-${extra}`).click();
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('provider-protocols')).toContainText(t(`developer.protocol.${extra}`));

		await page.getByRole('dialog').getByRole('button', {name: t('common.save'), exact: true}).click();
		await expect(page.getByText(t('settings.providers.save_success')).first()).toBeVisible();
		expect((await api.get(`/api/v1/admin/providers/${seed.providerId}`)).protocols).toEqual([extra]);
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
