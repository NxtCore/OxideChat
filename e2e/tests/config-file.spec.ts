import {test, expect, saveSettings, type Api} from './support/fixtures';

test.skip(process.env.E2E_WEB !== 'solid', 'The legacy app does not show what the configuration file sets');

async function fileProvider(api: Api) {
	const providers: {id: string; name: string; is_enabled: boolean; managed_by_config_file: boolean}[] = await api.get('/api/v1/admin/providers');
	const provider = providers.find(provider => provider.managed_by_config_file);
	expect(provider?.name).toBe('From the file');
	return provider!;
}

test.describe('configuration file', () => {
	test('a setting of the file is read-only and its neighbours are not', async ({page, api, t}) => {
		expect(await api.get('/api/v1/admin/config/file')).toEqual({settings: ['subagents_max_per_turn']});
		const {subagents} = await api.get('/api/v1/base');
		expect(subagents.max_per_turn).toBe(8);

		await page.goto('/settings/admin-config?tab=chat');
		await expect(page.getByTestId('config-subagents-per-turn')).toBeDisabled();
		await expect(page.getByTestId('config-file-badge').filter({visible: true})).toHaveCount(1);
		await expect(page.getByText(t('settings.config_file.setting_hint'))).toBeVisible();

		const concurrent = page.getByTestId('config-subagents-concurrent');
		await concurrent.fill(String(subagents.max_concurrent + 1));
		await saveSettings(page);
		expect((await api.get('/api/v1/base')).subagents).toEqual({...subagents, max_concurrent: subagents.max_concurrent + 1});
		await api.patch('/api/v1/admin/config', {subagents});

		await expect(api.patch('/api/v1/admin/config', {subagents: {...subagents, max_per_turn: 9}})).rejects.toThrow(/409.*managed_by_config_file/s);
	});

	test('a provider of the file can be tested but not changed', async ({page, api, t}) => {
		const provider = await fileProvider(api);

		await page.goto('/settings/providers');
		const row = page.locator('[data-provider="From the file"]');
		await expect(row.getByTestId('config-file-badge')).toBeVisible();
		await expect(row.getByTestId(`provider-enabled-${provider.id}`)).toBeDisabled();

		await row.getByRole('link').click();
		await expect(page.getByTestId('provider-config-file')).toContainText(t('settings.config_file.provider_hint'));
		await expect(page.getByTestId('provider-enabled')).toBeDisabled();
		await expect(page.getByTestId('provider-delete')).toHaveCount(0);
		await expect(page.locator('#provider-name')).toBeDisabled();
		await expect(page.locator('#provider-name')).toHaveValue('From the file');
		await expect(page.locator('#api-key')).toBeDisabled();
		await expect(page.getByTestId('provider-kind')).toBeDisabled();
		await expect(page.getByTestId('provider-auth-key')).toBeDisabled();
		await expect(page.getByTestId('provider-test')).toBeEnabled();

		await page.getByTestId('provider-tab-models').click();
		await expect(page.getByTestId('provider-model-add')).toBeDisabled();
		await expect(page.getByTestId('settings-save-bar')).toBeHidden();
	});

	test('the API refuses to change or delete a provider of the file', async ({api}) => {
		const provider = await fileProvider(api);
		await expect(api.put(`/api/v1/admin/providers/${provider.id}`, {is_enabled: true})).rejects.toThrow(/409.*managed_by_config_file/s);
		await expect(api.delete(`/api/v1/admin/providers/${provider.id}`)).rejects.toThrow(/409.*managed_by_config_file/s);
		expect((await fileProvider(api)).is_enabled).toBe(false);
	});
});
