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
