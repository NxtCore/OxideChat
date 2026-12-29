import {expect, type Page} from '@playwright/test';
import type {Api} from './fixtures';
import {LLM, MOCK_PRICING} from './constants';
import type {Pricing} from './cost';

export type SyncedModel = {id: string; publicId: string; displayName: string};

export async function createSyncedProvider(api: Api, name: string, providerConfig = LLM): Promise<{providerId: string; model: SyncedModel}> {
	const provider = await api.post('/api/v1/admin/providers', {kind: providerConfig.kind, name, base_url: providerConfig.baseUrl, api_key: providerConfig.apiKey});
	const sync = await api.post(`/api/v1/admin/providers/${provider.id}/sync`);
	expect(sync.success, `syncing ${name}: ${JSON.stringify(sync)}`).toBe(true);

	const models: {id: string; model_id: string; display_name: string}[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
	const model = models.find(candidate => candidate.model_id === providerConfig.model || candidate.model_id.endsWith(`/${providerConfig.model}`));
	expect(model, `model "${providerConfig.model}" among ${models.length} synced models of ${name}`).toBeTruthy();
	return {providerId: provider.id, model: {id: model!.id, publicId: model!.model_id, displayName: model!.display_name}};
}

export async function createBrokenProvider(api: Api, name: string): Promise<{providerId: string; model: SyncedModel}> {
	const {providerId, model} = await createSyncedProvider(api, name);
	await api.put(`/api/v1/admin/providers/${providerId}`, {api_key: 'invalid-e2e-key'});
	await api.patch(`/api/v1/admin/models/${model.id}`, {display_name: name});
	return {providerId, model: {...model, displayName: name}};
}

export async function ensurePricing(api: Api, modelId: string, providerConfig = LLM): Promise<Pricing> {
	const effective = await api.get(`/api/v1/admin/models/${modelId}/pricing`);
	const pricing: Pricing = {...(effective.override_pricing ?? {}), input: Number(effective.effective_input), output: Number(effective.effective_output)};
	if (pricing.input > 0 || pricing.output > 0) return pricing;
	if (!providerConfig.isMock) throw new Error(`Model ${providerConfig.model} has no catalog pricing, so costs cannot be verified. Pick a model with known pricing.`);
	const override = {input: MOCK_PRICING.input, output: MOCK_PRICING.output, cache_read: null, cache_write: null, reasoning: null, input_audio: null, output_audio: null, tiers: []};
	await api.put(`/api/v1/admin/models/${modelId}/pricing`, {pricing: override});
	return override;
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** Opens a saved provider's page, optionally on one of its tabs. */
export async function openProviderPage(page: Page, providerId: string, tab?: string) {
	await page.goto(`/settings/providers/${providerId}`);
	await expect(page.getByTestId('provider-tab-connection')).toBeVisible();
	if (tab) await page.getByTestId(`provider-tab-${tab}`).click();
}

/** Saves a provider's page through the save bar and waits for the confirmation. */
export async function saveProviderPage(page: Page, t: Translate) {
	await page.getByTestId('settings-save-bar-save').click();
	await expect(page.getByText(t('settings.providers.save_success')).first()).toBeVisible();
}

/** Starts the setup of a new provider from one of the choices of its first step. */
export async function startProvider(page: Page, choice: string) {
	await page.goto('/settings/providers');
	await page.getByTestId('provider-add').click();
	await page.getByTestId(`provider-add-${choice}`).click();
}

/** Clicks Continue until the setup shows the given step. */
export async function continueTo(page: Page, step: string) {
	const target = page.getByTestId(`provider-step-${step}`);
	for (let i = 0; i < 6 && (await target.getAttribute('aria-current')) !== 'step'; i++) await page.getByTestId('provider-next').click();
	await expect(target).toHaveAttribute('aria-current', 'step');
}

/** Finishes the setup from its review step and returns the new provider's ID. */
export async function addProvider(page: Page, t: Translate): Promise<string> {
	await continueTo(page, 'review');
	await page.getByTestId('provider-save').click();
	await expect(page.getByText(t('settings.providers.save_success')).first()).toBeVisible();
	await page.waitForURL(/\/settings\/providers\/[0-9a-f-]{36}$/);
	return page.url().split('/').pop()!;
}

/** The checkbox of a route on a provider's endpoints step or tab. */
export const routeCheckbox = (page: Page, protocol: string) => page.getByTestId(`provider-protocol-${protocol}`).getByRole('checkbox');
