import {test, expect} from './support/fixtures';

test.describe('appearance themes', () => {
	test('re-importing a removed theme fetches it again', async ({page, t}) => {
		const themeUrl = 'https://tweakcn.com/themes/reimport-probe';
		const themeName = 'Reimport Probe';
		let requests = 0;

		await page.route('https://tweakcn.com/**', async route => {
			if (route.request().url().includes('reimport-probe')) requests++;
			const color = `rgb(${Math.max(requests, 1)}, 0, 0)`;
			await route.fulfill({
				status: 200,
				headers: {'access-control-allow-origin': '*'},
				json: {name: themeName, cssVars: {theme: {}, light: {primary: color}, dark: {primary: color}}},
			});
		});

		const importTheme = async () => {
			await page.getByRole('button', {name: t('settings.appearance.import_theme')}).click();
			const dialog = page.getByRole('dialog');
			await dialog.locator('#theme-url').fill(themeUrl);
			await dialog.getByRole('button', {name: t('settings.import')}).click();
			await expect(dialog).toBeHidden();
		};

		await page.goto('/settings/appearance');
		await importTheme();

		const deleteButton = page.getByRole('button', {name: `${t('common.delete')} ${themeName}`});
		await expect(deleteButton).toBeVisible();
		expect(requests).toBe(1);
		await expect.poll(() => page.evaluate(() => document.body.style.getPropertyValue('--primary'))).toBe('rgb(1, 0, 0)');

		await deleteButton.click();
		await expect(deleteButton).toHaveCount(0);

		await importTheme();
		await expect(deleteButton).toBeVisible();
		expect(requests).toBe(2);
		await expect.poll(() => page.evaluate(() => document.body.style.getPropertyValue('--primary'))).toBe('rgb(2, 0, 0)');
	});
});

test('a language change recovers after a translation outage', async ({page, tDe, api, allowErrors}) => {
	allowErrors(/503 .*i18n/, /Failed to fetch i18n bundle/);
	const language = (await api.get('/api/v1/users/@me')).preferences.language;
	let offline = true;
	try {
		await page.goto('/settings/appearance');
		await page.getByTestId('appearance-language').click();
		await page.getByTestId('appearance-language-de').click();
		await page.route('**/api/v1/i18n/de*', route => offline ? route.fulfill({status: 503, json: {}}) : route.continue());
		await page.getByTestId('settings-save-bar-save').click();
		const retry = page.getByTestId('boot-retry');
		await expect(retry).toBeVisible();
		offline = false;
		await retry.click();
		await expect(page.getByText(tDe('settings.appearance.language_description'))).toBeVisible();
	} finally {
		await api.patch('/api/v1/users/@me/preferences', {language});
	}
});
