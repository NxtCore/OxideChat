import type {Browser, Page} from '@playwright/test';
import {test, expect, type Api} from './support/fixtures';
import {uniqueName} from './support/gateway';

const PASSWORD = 'Reg1ster-Passw0rd!';
const setRegistration = (api: Api, enabled: boolean) => api.patch('/api/v1/admin/config', {registration: {enabled}});

async function asVisitor(browser: Browser, check: (visitor: Page) => Promise<void>) {
	const context = await browser.newContext({storageState: {cookies: [], origins: []}});
	try {
		await check(await context.newPage());
	} finally {
		await context.close();
	}
}

test.describe('local registration', () => {
	test('is off until an admin turns it on, then a visitor can sign up', async ({page, t, api, browser}) => {
		expect((await api.get('/api/v1/base')).registration.enabled).toBe(false);
		const username = uniqueName('reg').replace(/-/g, '');
		const email = `${username}@e2e.test`;

		await asVisitor(browser, async visitor => {
			await visitor.goto('/auth/login');
			await expect(visitor.getByLabel(t('auth.login.email'))).toBeVisible();
			await expect(visitor.getByTestId('login-register-link')).toHaveCount(0);
			await visitor.goto('/auth/register');
			await expect(visitor).toHaveURL(/\/auth\/login/);
			const response = await visitor.request.post('/api/v1/auth/register', {data: {email, username, password: PASSWORD}});
			expect(response.status()).toBe(403);
		});

		await page.goto('/settings/admin-config?tab=sign_in');
		await page.getByTestId('config-registration').click();
		await page.getByTestId('settings-save-bar-save').click();
		await expect(page.getByTestId('settings-save-bar')).toBeHidden();
		try {
			expect((await api.get('/api/v1/base')).registration.enabled).toBe(true);
			await asVisitor(browser, async visitor => {
				await visitor.goto('/auth/login');
				await visitor.getByTestId('login-register-link').getByRole('link').click();
				await visitor.getByLabel(t('auth.login.email')).fill(email);
				await visitor.getByLabel(t('auth.register.username')).fill(username);
				await visitor.locator('#password').fill(PASSWORD);
				await visitor.locator('#confirmPassword').fill(PASSWORD);
				await visitor.getByRole('button', {name: t('auth.register.submit')}).click();
				await expect(visitor).not.toHaveURL(/\/auth\//);
				await expect(visitor.locator('#chat-composer-textarea')).toBeVisible();
				await expect(visitor.getByTestId('model-selector')).toBeVisible();
			});
		} finally {
			await setRegistration(api, false);
		}
	});

	test('mismatched passwords are rejected before submitting', async ({t, api, browser}) => {
		await setRegistration(api, true);
		try {
			await asVisitor(browser, async visitor => {
				await visitor.goto('/auth/register');
				await visitor.getByLabel(t('auth.login.email')).fill('mismatch@e2e.test');
				await visitor.getByLabel(t('auth.register.username')).fill('mismatch');
				await visitor.locator('#password').fill(PASSWORD);
				await visitor.locator('#confirmPassword').fill('Different-Passw0rd!');
				await visitor.getByRole('button', {name: t('auth.register.submit')}).click();
				await expect(visitor.getByText(t('auth.register.passwords_mismatch'))).toBeVisible();
				await expect(visitor).toHaveURL(/\/auth\/register/);
			});
		} finally {
			await setRegistration(api, false);
		}
	});
});
