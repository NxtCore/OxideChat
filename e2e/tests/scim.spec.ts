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
		await page.getByTestId('scim-token-name').press('Enter');
		await expect(page.getByTestId('scim-token-create')).toBeDisabled();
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

		const row = page.getByTestId('scim-token-row').filter({hasText: 'Entra'});
		await row.getByTestId('scim-token-revoke').click();
		await page.getByTestId('scim-token-revoke-confirm').click();
		await expect(row).toHaveCount(0);
		expect((await scim('/Users')).status).toBe(401);
	} finally {
		await api.delete(`/api/v1/admin/oauth-providers/${provider.id}`);
	}
});

test('a group pushed through SCIM becomes a team whose members follow the identity provider', async ({page, api, baseURL}) => {
	const slug = 'e2e-scim-groups';
	const provider = await api.post('/api/v1/admin/oauth-providers', {
		slug,
		name: 'E2E Groups IdP',
		icon: null,
		endpoints: {issuer_url: MOCK_IDP_URL, authorization_url: null, token_url: null, userinfo_url: null},
		client_id: 'e2e-client',
		client_secret: 'e2e-scim-groups-secret',
		scopes: ['openid'],
		claim_mapping: {subject: 'sub', email: 'email', email_verified: 'email_verified', name: 'name', avatar: 'picture', groups: 'groups'},
		trust_email: false,
		allow_registration: false,
		enabled: true,
	});
	const unmanaged = await api.post('/api/v1/admin/teams', {name: `E2E Local ${Date.now()}`, description: null, allow_all_models: false});
	let teamId: string | undefined;
	try {
		const {secret} = await api.post('/api/v1/admin/scim/tokens', {name: 'Groups', provider_id: provider.id});
		const scim = (path: string, init: RequestInit = {}) =>
			fetch(`${baseURL}/api/v1/scim/v2${path}`, {...init, headers: {Authorization: `Bearer ${secret}`, 'Content-Type': 'application/scim+json'}});
		const email = `scim-group-${Date.now()}@e2e.test`;
		const user = await (await scim('/Users', {method: 'POST', body: JSON.stringify({userName: email, externalId: email, emails: [{value: email, primary: true}]})})).json();
		const groupName = `E2E Engineering ${Date.now()}`;

		const created = await scim('/Groups', {method: 'POST', body: JSON.stringify({displayName: groupName, externalId: 'grp-1', members: [{value: user.id}]})});
		expect(created.status).toBe(201);
		const group = await created.json();
		teamId = group.id;
		expect(group).toMatchObject({displayName: groupName, members: [{value: user.id, display: user.displayName}]});
		const found = await (await scim(`/Groups?filter=${encodeURIComponent(`displayName eq "${groupName}"`)}&excludedAttributes=members`)).json();
		expect(found.Resources).toEqual([expect.not.objectContaining({members: expect.anything()})]);

		const clash = await scim('/Groups', {method: 'POST', body: JSON.stringify({displayName: unmanaged.name})});
		expect(clash.status).toBe(409);
		expect(await clash.json()).toMatchObject({scimType: 'uniqueness'});
		const nested = await scim(`/Groups/${group.id}`, {method: 'PATCH', body: JSON.stringify({Operations: [{op: 'add', path: 'members', value: [{value: unmanaged.id}]}]})});
		expect(nested.status).toBe(400);

		await page.goto(`/settings/teams?team=${group.id}`);
		await expect(page.getByTestId('team-managed-badge').first()).toBeVisible();
		await expect(page.getByTestId('team-managed-note')).toContainText('E2E Groups IdP');
		await expect(page.getByTestId('team-name')).toBeDisabled();
		await expect(page.getByTestId(`team-member-${user.displayName}`)).toBeDisabled();
		expect((await page.request.put(`/api/v1/admin/teams/${group.id}/members`, {data: {user_ids: []}})).status()).toBe(409);

		const removed = await scim(`/Groups/${group.id}`, {method: 'PATCH', body: JSON.stringify({Operations: [{op: 'remove', path: `members[value eq "${user.id}"]`}]})});
		expect(removed.status).toBe(204);
		expect((await (await scim(`/Groups/${group.id}`)).json()).members).toEqual([]);

		expect((await scim(`/Groups/${group.id}`, {method: 'DELETE'})).status).toBe(204);
		expect((await scim(`/Groups/${group.id}`)).status).toBe(404);
		await page.reload();
		await expect(page.getByTestId('team-managed-note')).toHaveCount(0);
		await expect(page.getByTestId('team-name')).toBeEnabled();
	} finally {
		if (teamId) await api.delete(`/api/v1/admin/teams/${teamId}`);
		await api.delete(`/api/v1/admin/teams/${unmanaged.id}`);
		await api.delete(`/api/v1/admin/oauth-providers/${provider.id}`);
	}
});
