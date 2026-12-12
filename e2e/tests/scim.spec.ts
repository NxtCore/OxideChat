import type {Browser, Page} from '@playwright/test';
import {test, expect, collectBrowserErrors} from './support/fixtures';
import {MOCK_IDP_URL} from './support/constants';

const SLUG = 'e2e-scim-idp';

async function signIn(browser: Browser, baseURL: string, check: (page: Page) => Promise<void>) {
	const visitor = await browser.newContext({baseURL, storageState: {cookies: [], origins: []}});
	try {
		const page = await visitor.newPage();
		const problems = collectBrowserErrors(page);
		await page.goto('/auth/login');
		await page.getByTestId(`oauth-button-${SLUG}`).click();
		await check(page);
		expect(problems, 'browser errors and failed API calls in the visitor page').toEqual([]);
	} finally {
		await visitor.close();
	}
}

test('an identity provider provisions, signs in and disables a user through SCIM', async ({page, api, browser, baseURL, seed}) => {
	const provider = await api.post('/api/v1/admin/oauth-providers', {
		slug: SLUG,
		name: 'E2E SCIM IdP',
		icon: null,
		endpoints: {issuer_url: MOCK_IDP_URL, authorization_url: null, token_url: null, userinfo_url: null},
		client_id: 'e2e-client',
		client_secret: 'e2e-scim-client-secret',
		scopes: ['openid'],
		claim_mapping: {subject: 'sub', email: 'email', email_verified: 'email_verified', name: 'name', avatar: 'picture', groups: 'groups'},
		trust_email: false,
		allow_registration: false,
		enabled: true,
	});
	try {
		await page.goto('/settings/scim');
		await expect(page.getByTestId('scim-base-url')).toContainText('/api/v1/scim/v2');
		await page.getByTestId('scim-token-name').fill('Entra');
		await page.getByTestId('scim-token-create').click();
		const token = (await page.getByTestId('scim-token-secret').textContent())!.trim();
		expect(token).toMatch(/^oxs_/);

		const scim = (path: string, init: RequestInit = {}) =>
			fetch(`${baseURL}/api/v1/scim/v2${path}`, {...init, headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/scim+json'}});
		const subject = `scim-sub-${Date.now()}`;
		const email = `${subject}@e2e.test`;

		const created = await scim('/Users', {method: 'POST', body: JSON.stringify({userName: email, externalId: subject, active: 'True', emails: [{value: email, primary: true}]})});
		expect(created.status).toBe(201);
		expect(created.headers.get('content-type')).toContain('application/scim+json');
		const user = await created.json();
		expect(created.headers.get('location')).toBe(user.meta.location);
		const found = await (await scim(`/Users?filter=${encodeURIComponent(`userName eq "${email}"`)}`)).json();
		expect(found).toMatchObject({totalResults: 1, Resources: [{id: user.id, externalId: subject, active: true}]});
		expect((await scim(`/Users/${seed.adminId}`)).status).toBe(404);

		await fetch(`${MOCK_IDP_URL}/profile`, {method: 'POST', body: JSON.stringify({sub: subject, email: 'other@e2e.test', email_verified: false, name: 'Scim User'})});
		await signIn(browser, baseURL!, async visitor => {
			await expect(visitor).toHaveURL(url => !url.pathname.startsWith('/auth'));
			expect(JSON.stringify(await (await visitor.request.get('/api/v1/users/@me')).json())).toContain(email);
		});

		const patched = await scim(`/Users/${user.id}`, {method: 'PATCH', body: JSON.stringify({Operations: [{op: 'Replace', path: 'active', value: 'False'}]})});
		expect(await patched.json()).toMatchObject({active: false});
		await signIn(browser, baseURL!, async visitor => {
			await expect(visitor).toHaveURL(/\/auth\/error\?code=account_disabled/);
		});

		await page.getByTestId('scim-token-revoke').click();
		await page.getByTestId('scim-token-revoke-confirm').click();
		await expect(page.getByTestId('scim-token-row')).toHaveCount(0);
		expect((await scim('/Users')).status).toBe(401);
	} finally {
		await api.delete(`/api/v1/admin/oauth-providers/${provider.id}`);
	}
});
