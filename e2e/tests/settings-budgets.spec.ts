import {test, expect} from './support/fixtures';
import {ADMIN} from './support/constants';
import {uniqueName} from './support/gateway';

const overview = '/api/v1/admin/budgets/overview/users';

function createBudget(api: any, name: string) {
	return api.post('/api/v1/admin/budgets', {name, amount: '25', kind: 'pooled', interval: 'monthly', reset_strategy: 'calendar', on_exceed: 'block'});
}

test.describe('settings budgets', () => {
	test('saving an edited budget refreshes the visible Users tab', async ({page, api, seed, t}) => {
		const name = uniqueName('BudgetUsers');
		const renamed = uniqueName('BudgetUsersRenamed');
		const created = await createBudget(api, name);
		await api.put(`/api/v1/admin/budgets/${created.id}/assignments`, {targets: [{kind: 'user', id: seed.adminId}]});

		try {
			await page.goto(`/settings/budgets?budget=${created.id}`);
			const nameField = page.getByTestId('budget-name');
			await expect(nameField).toHaveValue(name);
			await nameField.fill(renamed);

			await page.getByRole('tab', {name: t('settings.budgets.tab_users')}).click();
			const panel = page.getByRole('tabpanel');
			await expect(page.getByTestId('budget-users-table')).toBeVisible();
			await panel.getByPlaceholder(t('settings.budgets.search_users')).fill(ADMIN.username);
			await expect(panel).toContainText(name);

			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByTestId('settings-save-bar')).toBeHidden();
			await expect(panel).toContainText(renamed);
			expect((await api.get('/api/v1/admin/budgets?size=100')).items.find((item: {id: string}) => item.id === created.id).name).toBe(renamed);
		} finally {
			await api.delete(`/api/v1/admin/budgets/${created.id}`);
		}
	});

	test('refreshing keeps the loaded table visible without skeletons', async ({page, t}) => {
		await page.goto('/settings/budgets');
		const panel = page.getByRole('tabpanel');
		await expect(page.getByTestId('budget-users-table')).toBeVisible();

		let release = () => {};
		const gate = new Promise<void>(resolve => {
			release = resolve;
		});
		let intercepted = false;
		await page.route(`**${overview}*`, async route => {
			intercepted = true;
			await gate;
			await route.continue();
		});

		await page.getByRole('button', {name: t('common.refresh'), exact: true}).click();
		await expect.poll(() => intercepted).toBe(true);
		await expect(page.getByTestId('budget-users-table')).toBeVisible();
		await expect(panel.locator('.animate-pulse')).toHaveCount(0);

		const response = page.waitForResponse(res => res.url().includes(overview));
		release();
		await response;
		await expect(page.getByTestId('budget-users-table')).toBeVisible();
		await expect(panel.locator('.animate-pulse')).toHaveCount(0);
	});

	test('leaving the page during its first load and coming back still shows the table', async ({page}) => {
		await page.goto('/settings/profile');
		await page.waitForLoadState('networkidle');
		let release = () => {};
		const gate = new Promise<void>(resolve => {
			release = resolve;
		});
		let started = 0;
		await page.route(`**${overview}*`, async route => {
			started++;
			await gate;
			await route.continue();
		});
		const open = (path: string) => page.locator(`a[href="${path}"]`).first().click();

		await open('/settings/budgets');
		await expect.poll(() => started).toBe(1);
		await open('/settings/profile');
		await expect(page.getByTestId('budget-create')).toHaveCount(0);
		await open('/settings/budgets');
		await expect(page.getByTestId('budget-create')).toBeVisible();
		release();
		await expect(page.getByTestId('budget-users-table')).toBeVisible();
	});

	test('a budget query opens only an existing budget and otherwise stays on Users', async ({page, api, t}) => {
		const name = uniqueName('BudgetQuery');
		const created = await createBudget(api, name);

		try {
			const requested: string[] = [];
			page.on('request', request => {
				const url = new URL(request.url());
				if (url.pathname.startsWith('/api/v1/admin/budgets')) requested.push(`${url.pathname}${url.search}`);
			});

			await page.goto(`/settings/budgets?budget=${created.id}`);
			await expect(page.getByTestId('budget-name')).toHaveValue(name);
			await expect(page.getByRole('tab', {name: t('settings.budgets.tab_budgets')})).toHaveAttribute('data-state', 'active');
			expect(requested.some(url => url.startsWith('/api/v1/admin/budgets/overview/users'))).toBe(false);
			expect(requested.some(url => url.startsWith('/api/v1/admin/budgets/overview/teams'))).toBe(false);
			expect(requested.some(url => url.startsWith('/api/v1/admin/budgets/resets'))).toBe(false);

			await page.goto('/settings/budgets?budget=00000000-0000-4000-8000-000000000000');
			await expect(page.getByRole('tab', {name: t('settings.budgets.tab_users')})).toHaveAttribute('data-state', 'active');
			await expect(page.getByTestId('budget-name')).toHaveCount(0);
			await expect(page.getByTestId('budget-users-table')).toBeVisible();

			await page.getByRole('tab', {name: t('settings.budgets.tab_budgets')}).click();
			await expect(page.getByTestId('budget-name')).not.toHaveValue('');
		} finally {
			await api.delete(`/api/v1/admin/budgets/${created.id}`);
		}
	});

	test('opening the budgets page loads only the visible Users tab', async ({page}) => {
		const requested: string[] = [];
		page.on('request', request => {
			const url = new URL(request.url());
			if (url.pathname.startsWith('/api/v1/admin/budgets')) requested.push(url.pathname);
		});

		await page.goto('/settings/budgets');
		await expect(page.getByTestId('budget-users-table')).toBeVisible();

		expect(requested).toContain('/api/v1/admin/budgets/overview/users');
		expect(requested.filter(path => path === '/api/v1/admin/budgets/overview/teams')).toEqual([]);
		expect(requested.filter(path => path === '/api/v1/admin/budgets/resets')).toEqual([]);
		expect(requested.filter(path => path === '/api/v1/admin/budgets')).toEqual([]);
	});

	test('a refresh that finishes after typing keeps the edit and the save bar', async ({page, api, t}) => {
		const name = uniqueName('BudgetRefreshDirty');
		const edited = uniqueName('BudgetRefreshEdited');
		const created = await createBudget(api, name);

		try {
			await page.goto(`/settings/budgets?budget=${created.id}`);
			const nameField = page.getByTestId('budget-name');
			await expect(nameField).toHaveValue(name);

			let release = () => {};
			const gate = new Promise<void>(resolve => {
				release = resolve;
			});
			let intercepted = false;
			await page.route('**/api/v1/admin/budgets?size=100', async route => {
				intercepted = true;
				await gate;
				await route.continue();
			});

			await page.getByRole('button', {name: t('common.refresh'), exact: true}).click();
			await expect.poll(() => intercepted).toBe(true);
			await nameField.fill(edited);
			const response = page.waitForResponse(res => res.url().includes('/api/v1/admin/budgets?size=100'));
			release();
			await response;
			await page.waitForLoadState('networkidle');
			await expect(nameField).toHaveValue(edited);
			await expect(page.getByTestId('settings-save-bar')).toBeVisible();
		} finally {
			await api.delete(`/api/v1/admin/budgets/${created.id}`);
		}
	});

	test('saving a renamed budget refreshes the history tab', async ({page, api, t}) => {
		const name = uniqueName('BudgetHistoryRename');
		const renamed = uniqueName('BudgetHistoryRenamed');
		const created = await createBudget(api, name);
		await api.post('/api/v1/admin/budgets/resets', {budget_id: created.id, reason: 'history test'});

		try {
			await page.goto(`/settings/budgets?budget=${created.id}`);
			await expect(page.getByTestId('budget-name')).toHaveValue(name);
			await page.getByRole('tab', {name: t('settings.budgets.tab_history')}).click();
			const panel = page.getByRole('tabpanel');
			await expect(panel).toContainText(name);

			await page.getByRole('tab', {name: t('settings.budgets.tab_budgets')}).click();
			await page.getByTestId('budget-name').fill(renamed);
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByTestId('settings-save-bar')).toBeHidden();

			await page.getByRole('tab', {name: t('settings.budgets.tab_history')}).click();
			await expect(panel).toContainText(renamed);
		} finally {
			await api.delete(`/api/v1/admin/budgets/${created.id}`);
		}
	});

	test('removing an assignment refreshes the history tab', async ({page, api, seed, t}) => {
		const name = uniqueName('BudgetHistoryAssign');
		const created = await createBudget(api, name);
		await api.put(`/api/v1/admin/budgets/${created.id}/assignments`, {targets: [{kind: 'user', id: seed.adminId}]});
		const users = await api.get(`${overview}?search=${ADMIN.username}`);
		const assigned = users.items.flatMap((user: any) => user.budgets).find((item: any) => item.budget.id === created.id);
		await api.post('/api/v1/admin/budgets/resets', {assignment_id: assigned.assignment_id, reason: 'history test'});

		try {
			await page.goto(`/settings/budgets?budget=${created.id}`);
			await expect(page.getByTestId('budget-name')).toHaveValue(name);
			await page.getByRole('tab', {name: t('settings.budgets.tab_history')}).click();
			const panel = page.getByRole('tabpanel');
			await expect(panel).toContainText(name);

			await page.getByRole('tab', {name: t('settings.budgets.tab_budgets')}).click();
			await expect(page.getByTestId('budget-assignments-remove')).toHaveCount(1);
			await page.getByTestId('budget-assignments-remove').click();
			await expect(page.getByTestId('settings-save-bar')).toBeVisible();
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByTestId('settings-save-bar')).toBeHidden();

			await page.getByRole('tab', {name: t('settings.budgets.tab_history')}).click();
			await expect(panel).not.toContainText(name);
		} finally {
			await api.delete(`/api/v1/admin/budgets/${created.id}`);
		}
	});

	test('refreshing a tab marks every other tab stale so each reloads on its next visit', async ({page, t}) => {
		const requested: string[] = [];
		page.on('request', request => {
			if (request.method() !== 'GET') return;
			const url = new URL(request.url());
			if (url.pathname.startsWith('/api/v1/admin/budgets')) requested.push(url.pathname);
		});
		const count = (path: string) => requested.filter(item => item === path).length;
		const users = '/api/v1/admin/budgets/overview/users';
		const teams = '/api/v1/admin/budgets/overview/teams';
		const budgets = '/api/v1/admin/budgets';
		const history = '/api/v1/admin/budgets/resets';

		await page.goto('/settings/budgets');
		await expect(page.getByTestId('budget-users-table')).toBeVisible();
		await expect.poll(() => count(users)).toBe(1);

		await page.getByRole('tab', {name: t('settings.budgets.tab_teams')}).click();
		await expect.poll(() => count(teams)).toBe(1);
		await page.getByRole('tab', {name: t('settings.budgets.tab_budgets')}).click();
		await expect.poll(() => count(budgets)).toBe(1);
		await page.getByRole('tab', {name: t('settings.budgets.tab_history')}).click();
		await expect.poll(() => count(history)).toBe(1);

		await page.getByRole('tab', {name: t('settings.budgets.tab_users')}).click();
		await expect.poll(() => count(users)).toBe(1);

		await page.getByRole('button', {name: t('common.refresh'), exact: true}).click();
		await expect.poll(() => count(users)).toBe(2);
		expect([count(teams), count(budgets), count(history)]).toEqual([1, 1, 1]);

		await page.getByRole('tab', {name: t('settings.budgets.tab_teams')}).click();
		await expect.poll(() => count(teams)).toBe(2);
		await page.getByRole('tab', {name: t('settings.budgets.tab_budgets')}).click();
		await expect.poll(() => count(budgets)).toBe(2);
		await page.getByRole('tab', {name: t('settings.budgets.tab_history')}).click();
		await expect.poll(() => count(history)).toBe(2);
	});
});
