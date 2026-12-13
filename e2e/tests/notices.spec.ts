import {test, expect} from './support/fixtures';
import {AUTH_FILES, ADMIN, MEMBER} from './support/constants';

const statusNotice = (providerId: string, title: string) => ({
	id: `provider_status:${providerId}`,
	updated_at: '2026-11-02T10:00:00Z',
	level: 'warning',
	title,
	body: 'Elevated error rates',
	link: 'https://status.example.com/incidents/1',
	dismissible: true,
	provider_id: providerId,
});

test.describe('composer notices', () => {
	test('notices of the selected provider show worst first and stay hidden once dismissed', async ({page, t, seed}) => {
		const notices = [
			statusNotice(seed.providerId, 'Provider reports a partial outage'),
			{id: 'everyone', level: 'critical', title: 'Planned downtime tonight', body: null, link: null, dismissible: true, provider_id: null},
			statusNotice('00000000-0000-0000-0000-000000000000', 'Other provider is down'),
		];
		await page.route('**/api/v1/notices', route => route.fulfill({json: notices}));

		const selectModel = async () => {
			await page.getByTestId('model-selector').click();
			await page.getByPlaceholder(t('chat.model_selector.search_models')).fill(seed.model.displayName);
			await page.getByText(seed.model.displayName, {exact: true}).last().click();
		};
		await page.goto('/');
		await selectModel();

		const composer = page.getByTestId('chat-composer');
		const shown = composer.getByTestId('composer-notice');
		await expect(shown).toHaveCount(1);
		await expect(shown).toHaveAttribute('data-level', 'critical');
		await page.getByTestId('composer-notices-toggle').click();
		await expect(shown).toHaveCount(2);
		await expect(shown.nth(1)).toContainText('Elevated error rates');
		await composer.getByTestId('composer-file-input').setInputFiles({name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Meeting notes')});
		const attachment = composer.getByTestId('attached-file');
		await expect(attachment).toBeVisible();
		const lastNotice = await shown.last().boundingBox();
		expect(lastNotice!.y + lastNotice!.height).toBeLessThanOrEqual((await attachment.boundingBox())!.y);
		await expect(shown.nth(1).getByRole('link', {name: t('notices.details')})).toHaveAttribute('href', 'https://status.example.com/incidents/1');
		await expect(page.getByText('Other provider is down')).toHaveCount(0);

		await shown.nth(1).getByRole('button', {name: t('notices.dismiss')}).click();
		await expect(shown).toHaveCount(1);
		await expect(attachment).toHaveText('notes.txt');
		notices[0]!.title = 'Der Anbieter meldet einen Teilausfall';
		await page.reload();
		await selectModel();
		await expect(page.getByTestId('composer-notices-toggle')).toHaveCount(0);
		await expect(page.getByTestId('composer-notice')).toHaveCount(1);
		await expect(page.getByTestId('composer-notice')).toHaveAttribute('data-level', 'critical');
	});
});

test.describe('notice cache isolation', () => {
	test.use({storageState: {cookies: [], origins: []}});

	test('a late response cannot replace the next account’s notices', async ({page, t}) => {
		const login = async (user: typeof MEMBER | typeof ADMIN) => {
			await page.getByLabel(t('auth.login.email')).fill(user.email);
			await page.getByLabel(t('auth.login.password')).fill(user.password);
			await page.getByRole('button', {name: t('auth.login.submit')}).click();
		};
		let unblock!: () => void;
		const blocked = new Promise<void>(resolve => { unblock = resolve; });
		let calls = 0;
		await page.route('**/api/v1/notices', async route => {
			const first = ++calls === 1;
			if (first) await blocked;
			await route.fulfill({json: [{id: 'private', title: first ? 'Member update' : 'Admin update', level: 'info', dismissible: false}]});
		});
		await page.goto('/auth/login');
		const pending = page.waitForRequest('**/api/v1/notices');
		await login(MEMBER);
		const memberRequest = await pending;
		await page.getByText(MEMBER.username).first().click();
		await page.getByText(t('sidebar.logout')).click();
		await login(ADMIN);
		const banner = page.getByTestId('composer-notice');
		await expect(banner).toContainText('Admin update');
		unblock();
		await (await memberRequest.response())!.finished();
		await expect(banner).toContainText('Admin update');
	});
});

test.describe('notice scheduling', () => {
	test.use({timezoneId: 'America/New_York'});

	test('editing a title keeps both instants in a repeated minute and allows an explicit offset change', async ({page, api, t}) => {
		const title = `Clock change ${Date.now()}`;
		const schedule = {starts_at: '2027-11-07T06:30:10.123Z', ends_at: '2027-11-07T06:30:50Z'};
		const id = await api.post('/api/v1/admin/notices', {
			title, level: 'info', dismissible: true, ...schedule, assignments: {targets: [{kind: 'everyone'}]},
		});
		const path = `/api/v1/admin/notices/${id}`;
		const row = page.getByTestId('admin-notice').filter({hasText: title});
		const save = async () => {
			const pending = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'PUT');
			await page.getByTestId('notice-save').click();
			const response = await pending;
			expect(response.ok()).toBe(true);
			return response.request().postDataJSON();
		};
		try {
			await page.goto('/settings/notices');
			await row.getByTestId('notice-edit').click();
			await expect(page.locator('#notice-start')).toHaveValue('2027-11-07T01:30:10');
			await expect(page.getByTestId('notice-start-offset')).toHaveText('UTC-05:00');
			await page.locator('#notice-title').fill(title + ' edited');
			const unchanged = await save();
			expect(Date.parse(unchanged.starts_at)).toBe(Date.parse(schedule.starts_at));
			expect(Date.parse(unchanged.ends_at)).toBe(Date.parse(schedule.ends_at));
			await expect(row).toContainText(title + ' edited');
			await row.getByTestId('notice-edit').click();
			await page.locator('#notice-start').fill('2027-03-14T02:30');
			await expect(page.getByText(t('notices.admin.nonexistent_time'))).toBeVisible();
			await expect(page.getByTestId('notice-save')).toBeDisabled();
			await page.locator('#notice-start').fill('2027-11-07T01:20');
			await page.getByTestId('notice-start-offset').click();
			await page.getByRole('option', {name: 'UTC-05:00'}).click();
			expect((await save()).starts_at).toBe('2027-11-07T06:20:00.000Z');
		} finally {
			await api.delete(path);
		}
	});
});

test.describe('notice administration', () => {
	test('page through a large model catalog and retain selections across filters', async ({page, t}) => {
		const models = Array.from({length: 634}, (_, index) => ({
			id: String(index + 1), kind: 'model', label: `OpenCode / Chat ${String(index + 1).padStart(3, '0')}`,
		}));
		const other = {id: 'other', kind: 'model', label: 'Other / Chat'};
		const providers = [{id: 'oc', name: 'OpenCode'}, {id: 'other', name: 'Other'}];
		const kinds = ['everyone', 'team', 'user', 'model', 'preset', 'provider'];
		const filterRequests: (string | null)[] = [];
		await page.route('**/api/v1/assignments/options*', route => {
			const params = new URL(route.request().url()).searchParams;
			expect(params.get('context')).toBe('notices');
			const includeFilters = params.get('include_provider_filters') === 'true';
			if (includeFilters) filterRequests.push(params.get('kind'));
			const provider = params.get('provider_id');
			const q = params.get('q') ?? '';
			const rows = provider === 'oc' ? models : provider === 'other' ? [other] : [...models, other];
			const matches = rows.filter(row => row.label.includes(q) || `vendor/alias-${row.id}` === q);
			const start = (Number(params.get('page')) - 1) * 50;
			return route.fulfill({json: {
				kinds, providers: includeFilters ? providers : null,
				items: matches.slice(start, start + 50), total: matches.length, has_more: start + 50 < matches.length,
			}});
		});

		await page.goto('/settings/notices');
		await page.getByTestId('notice-create').click();
		await page.getByTestId('notice-targets-add').click();
		const modelTab = page.getByTestId('notice-targets-filter-model');
		await expect(modelTab).toBeVisible();
		expect(filterRequests).toEqual([]);
		await modelTab.click();
		const count = page.getByTestId('notice-targets-count');
		const option = (id: string) => page.getByTestId(`notice-targets-option-model:${id}`);
		const selectProvider = async (name: string) => {
			await page.getByTestId('notice-targets-provider').click();
			await page.getByRole('option', {name, exact: true}).click();
		};
		await selectProvider('OpenCode');
		await expect(count).toHaveText(t('assignments.model_count').replace('{shown}', '50').replace('{total}', '634'));
		await expect(option('4')).toBeInViewport();
		await option('1').click();
		await page.getByTestId('notice-targets-results').evaluate(element => {
			element.scrollTop = element.scrollHeight;
		});
		await expect(option('100')).toBeAttached();
		await expect(count).toHaveText(t('assignments.model_count').replace('{shown}', '100').replace('{total}', '634'));
		await option('51').click();
		const search = page.getByTestId('notice-targets-search');
		await search.fill('vendor/alias-634');
		await option('634').click();
		await search.clear();
		await selectProvider('Other');
		await expect(option('other')).toBeVisible();
		await expect(option('1')).toHaveCount(0);
		await selectProvider('OpenCode');
		await expect(option('1')).toHaveAttribute('aria-pressed', 'true');
		const assign = page.getByTestId('notice-targets-add');
		await assign.click();
		await expect(modelTab).toBeHidden();
		await assign.click();
		await expect(option('1')).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByTestId('notice-targets-provider')).toContainText('OpenCode');
		expect(filterRequests).toEqual(['model']);
		await page.setViewportSize({width: 390, height: 844});
		await expect(count).toBeInViewport();
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('notice-targets-label')).toContainText(['Chat 001', 'Chat 051', 'Chat 634']);
	});

	test('admins can target, publish, revise and remove a Markdown notice', async ({page, seed, t, request}) => {
		const title = `Beta preview ${Date.now()}`;
		const row = page.getByTestId('admin-notice').filter({hasText: title});
		const banner = page.getByTestId('composer-notice').filter({hasText: title});
		const openChat = async () => {
			await page.goto('/');
			await page.getByTestId('model-selector').click();
			await page.getByPlaceholder(t('chat.model_selector.search_models')).fill(seed.model.displayName);
			await page.getByText(seed.model.displayName, {exact: true}).last().click();
		};
		await page.goto('/settings/notices');
		await page.getByTestId('notice-create').click();
		await page.locator('#notice-title').fill(title);
		await expect(page.getByTestId('notice-save')).toBeEnabled();
		await page.locator('#notice-start').fill('2030-10-24T11:00');
		await page.locator('#notice-end').fill('2030-10-24T10:00');
		await expect(page.getByTestId('notice-save')).toBeDisabled();
		await page.locator('#notice-start').clear();
		await page.locator('#notice-end').clear();
		await page.locator('#notice-body').fill('Use **with caution**.');
		await page.locator('#notice-link').fill('https://example.org/details');
		await page.getByTestId('notice-targets-add').click();
		await page.getByTestId('notice-targets-filter-everyone').click();
		await expect(page.getByTestId('notice-targets-option-everyone')).toHaveAttribute('aria-pressed', 'true');
		await page.keyboard.press('Escape');
		await page.getByTestId('notice-targets-add').click();
		await page.getByTestId('notice-targets-filter-model').click();
		await page.getByTestId(`notice-targets-option-model:${seed.model.id}`).click();
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('notice-save')).toBeInViewport();
		await page.route('**/api/v1/admin/notices', route => route.fulfill({status: 400, json: {}}), {times: 1});
		await page.getByTestId('notice-save').click();
		await expect(page.getByText(t('notices.admin.save_error'), {exact: true})).toBeVisible();
		const created = page.waitForResponse(r => r.url().endsWith('/admin/notices') && r.request().method() === 'POST');
		await page.getByTestId('notice-save').click();
		const response = await created;
		expect(response.ok()).toBe(true);
		const id = await response.json();
		let deleted = false;
		try {
			await expect(row).toBeVisible();
			await expect(row.getByTestId('notice-mute')).toHaveCount(0);
			await openChat();
			await expect(banner.locator('strong')).toHaveText('with caution');
			await expect(banner.getByRole('link')).toHaveAttribute('href', 'https://example.org/details');
			await banner.getByRole('button', {name: t('notices.dismiss')}).click();
			await expect(banner).toHaveCount(0);
			const assigned = await request.get(`/api/v1/admin/notices/${id}/assignments`);
			const {targets} = await assigned.json();
			targets.push({kind: 'provider', id: seed.providerId});
			const update = await request.put(`/api/v1/admin/notices/${id}/assignments`, {data: {targets}});
			expect(update.ok()).toBe(true);
			expect((await update.json()).targets).toContainEqual(expect.objectContaining({kind: 'provider', id: seed.providerId}));
			const refreshed = page.waitForResponse(r => r.url().endsWith('/api/v1/notices'));
			await openChat();
			expect((await (await refreshed).json()).some((notice: {id: string}) => notice.id === id)).toBe(true);
			await expect(banner).toHaveCount(0);
			await page.goto('/settings/notices');
			await row.getByTestId('notice-edit').click();
			await expect(page.getByTestId('notice-targets')).toContainText(seed.model.displayName);
			await page.locator('#notice-level').click();
			await page.getByRole('option', {name: t('notices.admin.critical')}).click();
			await expect(page.locator('#notice-dismissible')).toBeDisabled();
			await page.getByTestId('notice-save').click();
			await expect(row).toContainText(t('notices.admin.critical'));
			await openChat();
			await expect(banner).toHaveAttribute('data-level', 'critical');
			await expect(banner.getByRole('button', {name: t('notices.dismiss')})).toHaveCount(0);
			await page.goto('/settings/notices');
			await row.getByTestId('notice-delete').click();
			await page.route(`**/api/v1/admin/notices/${id}`, route => route.fulfill({status: 400, json: {}}), {times: 1});
			await page.getByTestId('notice-confirm-delete').click();
			await expect(page.getByText(t('notices.admin.delete_error'), {exact: true})).toBeVisible();
			await page.getByTestId('notice-confirm-delete').click();
			await expect(row).toHaveCount(0);
			expect((await request.get(`/api/v1/admin/notices/${id}/assignments`)).status()).toBe(404);
			deleted = true;
		} finally {
			if (!deleted && typeof id === 'string') await request.delete(`/api/v1/admin/notices/${id}`);
		}
	});


	test('lists providers and supports filtering the real notice history', async ({page, seed, api, t}) => {
		const providers = await api.get('/api/v1/admin/notices/providers');
		const provider = providers.find((row: {id: string}) => row.id === seed.providerId);
		expect(provider).toBeDefined();
		await page.goto('/settings/notices');
		await expect(page.getByTestId('notices-filter-source')).toBeVisible();
		await page.getByTestId('notices-providers').click();
		await expect(page.getByTestId('notice-provider').filter({hasText: provider.name}).first()).toBeVisible();
		await page.getByTestId('notices-timeline').click();
		const response = page.waitForResponse(r => r.url().includes('/admin/notices?') && r.url().includes('state=resolved'));
		await page.getByTestId('notices-filter-state').click();
		await page.getByRole('option', {name: t('notices.admin.resolved')}).click();
		expect((await response).ok()).toBe(true);
	});

	test('an incident can be muted independently of its provider', async ({page, seed, t}) => {
		const notice = {...statusNotice(seed.providerId, 'Demo reports degraded performance'), id: 'incident-1', updated_at: '2026-11-02T10:00:00Z'};
		const row = {notice, provider_name: 'Demo', source: 'provider_status', state: 'active', muted: false, provider_muted: false, created_at: notice.updated_at, resolved_at: null};
		const provider = {id: seed.providerId, name: 'Demo', status: 'degraded', muted: false, checked_at: notice.updated_at, page_url: 'https://status.example.com'};
		await page.route(/\/api\/v1\/admin\/notices(?:[/?]|$)/, route => {
			const req = route.request();
			const path = new URL(req.url()).pathname;
			if (req.method() === 'PUT') {
				const {muted} = req.postDataJSON();
				if (path === '/api/v1/admin/notices/incident-1/mute') row.muted = muted;
				else if (path === `/api/v1/admin/notices/providers/${seed.providerId}/mute`) provider.muted = muted;
				else return route.abort();
				row.provider_muted = provider.muted;
				row.state = row.muted || provider.muted ? 'muted' : 'active';
				return route.fulfill({json: null});
			}
			if (path.endsWith('/providers')) return route.fulfill({json: [provider]});
			return route.fulfill({json: {items: [row], has_more: false}});
		});
		await page.goto('/settings/notices');
		await expect(page.getByTestId('admin-notice')).toContainText(notice.body);
		await page.route('**/api/v1/admin/notices/incident-1/mute', route => route.fulfill({status: 400, json: {}}), {times: 1});
		await page.getByTestId('notice-mute').click();
		await expect(page.getByText(t('notices.admin.mute_error'), {exact: true})).toBeVisible();
		await page.getByTestId('notice-mute').click();
		await expect(page.getByTestId('notice-mute')).toHaveText(t('notices.admin.unmute'));
		await page.reload();
		await expect(page.getByTestId('admin-notice')).toContainText(t('notices.admin.muted'));
		await page.getByTestId('notices-providers').click();
		const toggle = page.getByTestId('notice-provider').getByRole('switch');
		await expect(toggle).toBeChecked();
		await toggle.click();
		await expect(toggle).not.toBeChecked();
		await page.getByTestId('notices-timeline').click();
		await expect(page.getByTestId('notice-mute')).toBeDisabled();
		await expect(page.getByTestId('admin-notice')).toContainText(t('notices.admin.provider_muted'));
	});
});

test.describe('member notice access', () => {
	test.use({storageState: AUTH_FILES.member});

	test('members can read composer notices but cannot list or mute admin notices', async ({request, seed}) => {
		expect((await request.get('/api/v1/notices')).ok()).toBe(true);
		for (const context of ['notices', 'budgets', 'guardrails']) {
			expect((await request.get(`/api/v1/assignments/options?context=${context}`)).status()).toBe(403);
		}
		expect((await request.delete(`/api/v1/admin/notices/${seed.providerId}`)).status()).toBe(403);
		for (const url of ['/api/v1/admin/notices', '/api/v1/admin/notices/providers']) {
			expect((await request.get(url)).status()).toBe(403);
			expect((await request.put(`${url}/${seed.providerId}/mute`, {data: {muted: true}})).status()).toBe(403);
		}
	});
});
