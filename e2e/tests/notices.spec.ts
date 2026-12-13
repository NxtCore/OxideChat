import {test, expect} from './support/fixtures';
import {AUTH_FILES} from './support/constants';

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

		const shown = page.getByTestId('composer-notice');
		await expect(shown).toHaveCount(1);
		await expect(shown).toHaveAttribute('data-level', 'critical');
		await page.getByTestId('composer-notices-toggle').click();
		await expect(shown).toHaveCount(2);
		await expect(shown.nth(1)).toContainText('Elevated error rates');
		await expect(shown.nth(1).getByRole('link', {name: t('notices.details')})).toHaveAttribute('href', 'https://status.example.com/incidents/1');
		await expect(page.getByText('Other provider is down')).toHaveCount(0);

		await shown.nth(1).getByRole('button', {name: t('notices.dismiss')}).click();
		await expect(shown).toHaveCount(1);
		notices[0]!.title = 'Der Anbieter meldet einen Teilausfall';
		await page.reload();
		await selectModel();
		await expect(page.getByTestId('composer-notices-toggle')).toHaveCount(0);
		await expect(page.getByTestId('composer-notice')).toHaveCount(1);
		await expect(page.getByTestId('composer-notice')).toHaveAttribute('data-level', 'critical');
	});
});

test.describe('notice administration', () => {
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
		for (const url of ['/api/v1/admin/notices', '/api/v1/admin/notices/providers']) {
			expect((await request.get(url)).status()).toBe(403);
			expect((await request.put(`${url}/${seed.providerId}/mute`, {data: {muted: true}})).status()).toBe(403);
		}
	});
});
