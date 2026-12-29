import {test, expect} from './support/fixtures';
import {ADMIN, MEMBER} from './support/constants';
import {uniqueName} from './support/gateway';

test('a signed-in visit to login opens a usable chat', async ({page}) => {
	await page.goto('/auth/login');
	await expect(page).toHaveURL('/');
	await expect(page.getByTestId('model-selector')).toBeVisible();
});

test('a failed account lookup offers retry and recovers without a reload', async ({page, allowErrors}) => {
	allowErrors(/503 .*users\/@me/);
	let offline = true;
	await page.route('**/api/v1/users/@me', route => offline ? route.fulfill({status: 503, json: {}}) : route.continue());
	await page.goto('/');
	const retry = page.getByTestId('boot-retry');
	await expect(retry).toBeVisible();
	offline = false;
	await retry.click();
	await expect(page.getByTestId('model-selector')).toBeVisible();
	await expect(retry).toBeHidden();
});

test('a translation outage offers retry and recovers automatically with a healthy account and base', async ({page, allowErrors}) => {
	allowErrors(/503 .*i18n/, /Failed to fetch i18n bundle/);
	let offline = true;
	await page.route('**/api/v1/i18n/**', route => offline ? route.fulfill({status: 503, json: {}}) : route.continue());
	await page.goto('/');
	const retry = page.getByTestId('boot-retry');
	await expect(retry).toBeVisible();
	offline = false;
	await expect(page.getByTestId('model-selector')).toBeVisible();
	await expect(retry).toBeHidden();
});

test.describe('authentication', () => {
	test.use({storageState: {cookies: [], origins: []}});

	test('a delayed provider lookup cannot set another account’s default model', async ({page, api, seed, t}) => {
		await api.post('/api/v1/auth/login', {email: ADMIN.email, password: ADMIN.password});
		const preferences = '/api/v1/users/@me/preferences';
		const {default_model_key, default_provider_slug} = (await api.get('/api/v1/users/@me')).preferences;
		await api.patch(preferences, {default_model_key: null, default_provider_slug: 'existing'});
		const held = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		try {
			await page.goto('/');
			await page.getByTestId('model-selector').click();
			const row = page.getByTestId('picker-model').filter({hasText: seed.model.publicId}).first();
			await row.hover();
			await page.route('**/api/v1/models/*/provider-options', async route => {
				const response = await route.fetch();
				held.resolve();
				await release.promise;
				await route.fulfill({response});
			});
			await row.getByRole('button', {name: t('chat.model_selector.toggle_default')}).click();
			await held.promise;
		} finally {
			await api.patch(preferences, {default_model_key, default_provider_slug});
		}
		await page.keyboard.press('Escape');
		await page.getByTestId('user-menu-trigger').click();
		await page.getByText(t('sidebar.logout')).click();
		await expect(page).toHaveURL(/\/auth\/login/);
		await page.getByLabel(t('auth.login.email')).fill(MEMBER.email);
		await page.getByLabel(t('auth.login.password')).fill(MEMBER.password);
		await page.getByRole('button', {name: t('auth.login.submit')}).click();
		await expect(page.getByTestId('model-selector')).toBeVisible();

		const before = (await api.get('/api/v1/users/@me')).preferences;
		const writes: string[] = [];
		page.on('request', request => {
			if (request.method() === 'PATCH' && request.url().endsWith(preferences)) writes.push(request.url());
		});
		const response = page.waitForResponse('**/api/v1/models/*/provider-options');
		release.resolve();
		await (await response).finished();
		await page.waitForLoadState('networkidle');
		expect(writes).toEqual([]);
		expect((await api.get('/api/v1/users/@me')).preferences.default_model_key).toBe(before.default_model_key);
	});

	test('signed-out visitors are sent to the login page', async ({page}) => {
		await page.goto('/settings/profile');
		await expect(page).toHaveURL(/\/auth\/login/);
	});

	test('the setup page is closed once an admin exists', async ({page}) => {
		await page.goto('/auth/setup');
		await expect(page).not.toHaveURL(/\/auth\/setup/);
	});

	test('a wrong password shows an error and stays on the login page', async ({page, t}) => {
		await page.goto('/auth/login');
		await page.getByLabel(t('auth.login.email')).fill(MEMBER.email);
		await page.getByLabel(t('auth.login.password')).fill('wrong-password-123!');
		await page.getByRole('button', {name: t('auth.login.submit')}).click();
		await expect(page.getByRole('alert')).toBeVisible();
		await expect(page).toHaveURL(/\/auth\/login/);
	});

	test('a member can log in and log out', async ({page, t}) => {
		await page.goto('/auth/login');
		await page.getByLabel(t('auth.login.email')).fill(MEMBER.email);
		await page.getByLabel(t('auth.login.password')).fill(MEMBER.password);
		await page.getByRole('button', {name: t('auth.login.submit')}).click();
		await expect(page).not.toHaveURL(/\/auth\//);

		await page.getByText(MEMBER.username).first().click();
		await page.getByText(t('sidebar.logout')).click();
		await expect(page).toHaveURL(/\/auth\/login/);

		await page.goto('/settings/profile');
		await expect(page).toHaveURL(/\/auth\/login/);
	});

	test('a failed sign-out keeps the account visible and allows another attempt', async ({page, t}) => {
		await page.goto('/auth/login');
		await page.getByLabel(t('auth.login.email')).fill(MEMBER.email);
		await page.getByLabel(t('auth.login.password')).fill(MEMBER.password);
		await page.getByRole('button', {name: t('auth.login.submit')}).click();
		await page.route('**/api/v1/auth/logout', route => route.fulfill({status: 409, json: {}}), {times: 1});
		const logout = async () => {
			await page.getByText(MEMBER.username).first().click();
			await page.getByText(t('sidebar.logout')).click();
		};
		await logout();
		await expect(page.getByText(t('auth.errors.logout_failed')).first()).toBeVisible();
		await expect(page).not.toHaveURL(/\/auth\//);
		await logout();
		await expect(page).toHaveURL(/\/auth\/login/);
	});

	test('signing out cancels the current upload and discards the rest of the batch', async ({page, t}) => {
		await page.goto('/auth/login');
		await page.getByLabel(t('auth.login.email')).fill(ADMIN.email);
		await page.getByLabel(t('auth.login.password')).fill(ADMIN.password);
		await page.getByRole('button', {name: t('auth.login.submit')}).click();
		const input = page.getByTestId('composer-file-input');
		await expect(input).toBeAttached();
		await page.evaluate(() => {
			const model = window.__oxideApp.$pinia.state.value.model;
			model.selectedModel = {...model.models[0], input_modalities: ['TEXT', 'IMAGE']};
		});
		await expect(input).toHaveAttribute('accept', /image/);
		const uploads: string[] = [];
		const first = page.waitForRequest(/\/api\/v1\/files\?/);
		await page.route(/\/api\/v1\/files\?/, route => {
			uploads.push(new URL(route.request().url()).searchParams.get('filename')!);
			if (uploads.length > 1) return route.abort();
		});
		const cancelled = page.waitForEvent('requestfailed', request => request.url().includes('/api/v1/files?'));
		await input.setInputFiles(['first.png', 'second.png'].map(name => ({name, mimeType: 'image/png', buffer: Buffer.from('pending')})));
		await first;
		await page.getByTestId('user-menu-trigger').click();
		await page.getByText(t('sidebar.logout')).click();
		await expect(page).toHaveURL(/\/auth\/login/);
		await cancelled;
		expect(uploads).toEqual(['first.png']);
	});

	test('logging in as someone else without a reload does not reuse the previous user\'s data', async ({page, t}) => {
		const login = async (user: {email: string; password: string}) => {
			await page.getByLabel(t('auth.login.email')).fill(user.email);
			await page.getByLabel(t('auth.login.password')).fill(user.password);
			const budget = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/me/budget');
			await page.getByRole('button', {name: t('auth.login.submit')}).click();
			await expect(page).not.toHaveURL(/\/auth\//);
			await budget;
		};
		const cachedUserData = () =>
			page.evaluate(() => {
				const state = window.__oxideApp.$pinia.state.value;
				const draftKeys = Object.keys(localStorage).filter(key => key.startsWith('oxide-chat-draft:'));
				return {
					notices: state.notices.notices,
					loadedAt: state.notices.loadedAt,
					budget: state.budget.myStatus,
					tools: state.preferences.userTools.length,
					mcpServers: state.preferences.userMcpServers.length,
					models: state.model.models.length,
					keys: state.developer?.keys.length ?? 0,
					presets: state.preset?.presets?.length ?? 0,
					presetScopes: state.preset?.scopes ?? null,
					presetDraft: state.preset?.draft ?? null,
					mcpAccounts: state.mcpConnections?.servers?.length ?? 0,
					mcpConnections: state.mcpConnections?.connections?.length ?? 0,
					mcpExcluded: state.mcpConnections?.excluded?.length ?? 0,
					chatDrafts: draftKeys.length,
				};
			});
		const seedMemberData = () =>
			page.evaluate(() => {
				const state = window.__oxideApp.$pinia.state.value;
				if (!state.preset) state.preset = {presets: [], loaded: false, stale: false, draft: null, scopes: null};
				if (!state.mcpConnections) state.mcpConnections = {servers: [], connections: [], loaded: false, stale: false, excluded: []};
				state.preset.presets = [{id: 'member-preset', key: 'presets/member-private', slug: 'member-private', name: 'Member Private Preset'}];
				state.preset.loaded = true;
				state.preset.scopes = {personal: true, teams: [], installation: false};
				state.preset.draft = {slug: '', name: 'Member Draft Preset'};
				state.mcpConnections.servers = [{id: 'member-server', name: 'Member MCP', shared: false}];
				state.mcpConnections.connections = [{id: 'member-conn', server_id: 'member-server', server_name: 'Member MCP', label: 'Private Account', account: 'member@e2e.test', expires_at: null, can_refresh: false, needs_reconnect: false, created_at: new Date().toISOString()}];
				state.mcpConnections.loaded = true;
				state.mcpConnections.excluded = ['member-conn'];
				localStorage.setItem('oxide-chat-draft:member-user-id:new', 'Member private draft text');
			});

		await page.goto('/auth/login');
		const memberNotice = {id: 'member-only', title: 'Private update', level: 'info', dismissible: false};
		await page.route('**/api/v1/notices', route => route.fulfill({json: [memberNotice]}), {times: 1});
		await login(MEMBER);
		await expect(page.getByTestId('composer-notice')).toContainText(memberNotice.title);

		await seedMemberData();
		const beforeLogout = await cachedUserData();
		expect(beforeLogout.presets).toBe(1);
		expect(beforeLogout.presetScopes).not.toBeNull();
		expect(beforeLogout.presetDraft).not.toBeNull();
		expect(beforeLogout.mcpAccounts).toBe(1);
		expect(beforeLogout.mcpConnections).toBe(1);
		expect(beforeLogout.mcpExcluded).toBe(1);
		expect(beforeLogout.chatDrafts).toBe(1);

		await page.getByText(MEMBER.username).first().click();
		await page.getByText(t('sidebar.logout')).click();
		await expect(page).toHaveURL(/\/auth\/login/);
		expect(await cachedUserData()).toEqual({
			notices: [],
			loadedAt: 0,
			budget: null,
			tools: 0,
			mcpServers: 0,
			models: 0,
			keys: 0,
			presets: 0,
			presetScopes: null,
			presetDraft: null,
			mcpAccounts: 0,
			mcpConnections: 0,
			mcpExcluded: 0,
			chatDrafts: 0,
		});

		const refreshed = page.waitForResponse(r => r.url().endsWith('/api/v1/notices'));
		await login(ADMIN);
		await refreshed;
		await expect(page.getByText(memberNotice.title)).toHaveCount(0);
	});

	test('Enter does not send a login the form refuses or is already sending', async ({page, t}) => {
		let logins = 0;
		const release = Promise.withResolvers<void>();
		await page.route('**/api/v1/auth/login', async route => {
			logins++;
			await release.promise;
			await route.continue();
		});
		await page.goto('/auth/login');
		const email = page.getByLabel(t('auth.login.email'));
		const password = page.locator('#password');
		await email.fill('not-an-email');
		await email.press('Enter');
		await password.fill(ADMIN.password);
		await password.press('Enter');
		await expect(email).toBeFocused();
		await email.fill(ADMIN.email);
		await password.fill('');
		await password.press('Enter');
		await page.getByRole('button', {name: t('auth.login.submit'), exact: true}).click();
		expect(logins).toBe(0);

		await password.fill(ADMIN.password);
		await password.press('Enter');
		await expect.poll(() => logins).toBe(1);
		await password.press('Enter');
		release.resolve();
		await expect(page).toHaveURL('/');
		expect(logins).toBe(1);
	});

	test('a visitor can register a new account', async ({page, t}) => {
		const username = uniqueName('reg').replace(/-/g, '');
		await page.goto('/auth/register');
		await page.getByLabel(t('auth.login.email')).fill(`${username}@e2e.test`);
		await page.getByLabel(t('auth.register.username')).fill(username);
		await page.locator('#password').fill('Reg1ster-Passw0rd!');
		await page.locator('#confirmPassword').fill('Reg1ster-Passw0rd!');
		await page.getByRole('button', {name: t('auth.register.submit')}).click();
		await expect(page).not.toHaveURL(/\/auth\//);
		await expect(page.locator('#chat-composer-textarea')).toBeVisible();
		await expect(page.getByTestId('model-selector')).toBeVisible();
	});

	test('mismatched passwords are rejected before submitting', async ({page, t}) => {
		await page.goto('/auth/register');
		await page.getByLabel(t('auth.login.email')).fill('mismatch@e2e.test');
		await page.getByLabel(t('auth.register.username')).fill('mismatch');
		await page.locator('#password').fill('Reg1ster-Passw0rd!');
		await page.locator('#confirmPassword').fill('Different-Passw0rd!');
		await page.getByRole('button', {name: t('auth.register.submit')}).click();
		await expect(page.getByText(t('auth.register.passwords_mismatch'))).toBeVisible();
		await expect(page).toHaveURL(/\/auth\/register/);
	});
});
