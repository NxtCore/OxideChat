import {test, expect} from './support/fixtures';
import {AUTH_FILES, MEMBER} from './support/constants';

test.describe('user settings', () => {
	test.use({storageState: AUTH_FILES.member});

	test('profile shows the signed-in user', async ({page}) => {
		await page.goto('/settings/profile');
		await expect(page.getByText(MEMBER.username).first()).toBeVisible();
		await expect(page.getByText(MEMBER.email).first()).toBeVisible();
	});

	test('profile copy and the custom usage range fit a narrow screen', async ({page, t}) => {
		test.skip(process.env.E2E_WEB !== 'solid', 'The NSH port is required.');
		await page.setViewportSize({width: 340, height: 780});
		await page.goto('/settings/profile');
		const copy = page.getByRole('button', {name: `${t('common.copy')} ${t('settings.profile.user_id')}`});
		await expect(copy).toBeInViewport({ratio: 1});
		await page.goto('/settings/usage');
		await page.getByTestId('analytics-date-filter').click();
		await page.getByText(t('settings.analytics.custom_range'), {exact: true}).click();
		const calendar = page.getByTestId('analytics-calendar');
		await expect(calendar).toBeInViewport({ratio: 1});
		await expect(calendar.locator('input').last()).toBeInViewport({ratio: 1});
	});

	test('display mode previews live, can be reset and survives a reload once saved', async ({page, t}) => {
		await page.goto('/settings/appearance');
		const bar = page.getByTestId('settings-save-bar');
		await page.getByText(t('settings.appearance.theme_light'), {exact: true}).click();
		if (await bar.isVisible()) await page.getByTestId('settings-save-bar-save').click();
		await expect(bar).toBeHidden();

		await page.getByText(t('settings.appearance.theme_dark'), {exact: true}).click();
		await expect(page.locator('body')).toHaveClass(/dark/);
		await page.getByTestId('settings-save-bar-reset').click();
		await expect(bar).toBeHidden();
		await expect(page.locator('body')).not.toHaveClass(/dark/);

		await page.getByText(t('settings.appearance.theme_dark'), {exact: true}).click();
		await page.getByTestId('settings-save-bar-save').click();
		await expect(page.getByText(t('settings.appearance.saved')).first()).toBeVisible();
		await expect(bar).toBeHidden();

		await page.reload();
		await expect(page.locator('body')).toHaveClass(/dark/);
		await expect(bar).toBeHidden();
	});
	test('language is picked per user and applies to the UI and backend messages', async ({page, api, t, tDe}) => {
		try {
			await page.goto('/settings/appearance');
			await page.getByTestId('appearance-language').click();
			await page.getByTestId('appearance-language-de').click();
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByText(tDe('settings.appearance.saved')).first()).toBeVisible();

			await page.reload();
			await expect(page.getByText(tDe('settings.appearance.language_description'))).toBeVisible();

			const response = await page.request.get('/api/v1/chats/00000000-0000-0000-0000-000000000000');
			const body = await response.json();
			expect(body.errors[0].message).toBe(tDe('errors.not_found'));
		} finally {
			await api.patch('/api/v1/users/@me/preferences', {language: null});
		}

		await page.reload();
		await expect(page.getByText(t('settings.appearance.language_description'))).toBeVisible();
	});

	test('links the documentation and the projects on GitHub', async ({page, t}) => {
		await page.goto('/settings/profile');
		const links = page.getByTestId('open-source-links');
		await expect(links.getByRole('link', {name: 'OxideChat'})).toHaveAttribute('href', 'https://github.com/NxtCore/OxideChat');
		await expect(links.getByRole('link', {name: 'Omniference'})).toHaveAttribute('href', 'https://github.com/Henrik-3/omniference');

		if (process.env.E2E_WEB !== 'nuxt') {
			const licenses = await links.getByRole('link', {name: t('open_source.licenses')}).getAttribute('href');
			const response = await page.request.get(licenses!);
			expect(await response.text()).toMatch(/^# Third-party notices[\s\S]*\nsolid-js [\d.]+ \(MIT\)/);
		}

		await page.goto('/');
		await page.getByTestId('user-menu-trigger').click();
		await expect(page.getByTestId('sidebar-docs-link')).toHaveAttribute('href', /^https:\/\/docs\.nxtcore\.app\/oxidechat\/(en|de)\/introduction$/);
		await expect(page.getByTestId('sidebar-docs-link')).toContainText(t('sidebar.documentation'));
	});
});
