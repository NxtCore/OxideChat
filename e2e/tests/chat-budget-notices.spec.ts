import type {Page} from '@playwright/test';
import {test, expect} from './support/fixtures';
import {AUTH_FILES} from './support/constants';

const MODELS = /\/api\/v1\/models(\?|$)/;
const MY_BUDGET = '**/api/v1/me/budget';

type Translator = (key: string, args?: Record<string, string | number>) => string;

let seq = 0;

function effectiveBudget(overrides: {
	name: string;
	amount: string;
	spent: string;
	remaining: string;
	interval?: string;
	resetStrategy?: string;
	onExceed?: string;
	exhausted?: boolean;
	resetsAt?: string | null;
}) {
	const n = ++seq;
	const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
	const onExceed = overrides.onExceed ?? 'block';
	return {
		budget: {
			id,
			name: overrides.name,
			description: null,
			amount: overrides.amount,
			kind: 'personal',
			interval: overrides.interval ?? 'monthly',
			reset_strategy: overrides.resetStrategy ?? 'calendar',
			on_exceed: onExceed,
			is_enabled: true,
			created_at: '2026-01-01T00:00:00Z',
			updated_at: '2026-01-01T00:00:00Z',
		},
		assignment_id: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
		team_id: null,
		user_id: null,
		api_key_id: null,
		amount: overrides.amount,
		spent: overrides.spent,
		remaining: overrides.remaining,
		window_start: '2026-01-01T00:00:00Z',
		resets_at: overrides.resetsAt ?? null,
		on_exceed: onExceed,
		exhausted: overrides.exhausted ?? false,
	};
}

function budgetStatus(budgets: unknown[], blockedModelIds: string[] = [], decision = 'allow') {
	return {budgets, decision, blocked_model_ids: blockedModelIds};
}

async function resetLabel(page: Page, api: any, t: Translator, iso: string): Promise<string> {
	const language = (await api.get('/api/v1/base')).language ?? 'en';
	const date = await page.evaluate(([value, locale]) => new Date(value).toLocaleString(locale, {dateStyle: 'medium', timeStyle: 'short'}), [iso, language]);
	return t('settings.budgets.resets_at_label', {date});
}

async function fakeTwoModels(page: Page, api: any): Promise<{blockedId: string}> {
	const real = await api.get('/api/v1/models?size=100');
	const first = real.items[0];
	const second = {...first, id: '20000000-0000-4000-8000-000000000001', model_id: `${first.model_id}-other`, display_name: `${first.display_name} Other`};
	await page.route(MODELS, route => route.fulfill({json: {has_more: false, items: [first, second]}}));
	return {blockedId: first.id};
}

test.describe('chat budget notices', () => {
	test('exhausted block budgets block every model and the notice names the later reset', async ({page, api, t}) => {
		const models = await api.get('/api/v1/models?size=100');
		const ids = models.items.map((model: {id: string}) => model.id);
		const earlier = '2026-02-01T00:00:00Z';
		const later = '2026-03-01T00:00:00Z';
		await page.route(MY_BUDGET, route =>
			route.fulfill({
				json: budgetStatus(
					[
						effectiveBudget({name: 'Daily cap', amount: '10', spent: '10', remaining: '0', interval: 'daily', exhausted: true, resetsAt: earlier}),
						effectiveBudget({name: 'Monthly cap', amount: '100', spent: '100', remaining: '0', interval: 'monthly', exhausted: true, resetsAt: later}),
					],
					ids,
					'block',
				),
			}),
		);
		await page.goto('/');

		const notice = page.getByTestId('budget-blocked-notice');
		await expect(notice).toBeVisible();
		const laterLabel = await resetLabel(page, api, t, later);
		const earlierLabel = await resetLabel(page, api, t, earlier);
		await expect(notice).toContainText(t('settings.budgets.composer_all_blocked', {reset: laterLabel}));
		await expect(notice).not.toContainText(earlierLabel);
		await expect(notice).not.toContainText(t('settings.budgets.other_models_available'));
		await expect(notice.getByRole('link', {name: t('settings.budgets.view_usage')})).toHaveAttribute('href', '/settings/usage');
	});

	test('only the selected model blocked shows the notice with the other-models hint', async ({page, api, t}) => {
		const {blockedId} = await fakeTwoModels(page, api);
		const resetsAt = '2026-04-01T00:00:00Z';
		await page.route(MY_BUDGET, route =>
			route.fulfill({
				json: budgetStatus([effectiveBudget({name: 'Solo cap', amount: '10', spent: '10', remaining: '0', exhausted: true, resetsAt})], [blockedId], 'block'),
			}),
		);
		await page.goto('/');

		const notice = page.getByTestId('budget-blocked-notice');
		await expect(notice).toBeVisible();
		const label = await resetLabel(page, api, t, resetsAt);
		await expect(notice).toContainText(t('settings.budgets.composer_blocked', {reset: label}));
		await expect(notice).toContainText(t('settings.budgets.other_models_available'));
	});

	test('a rolling budget names the rolling window in the notice and the picker label', async ({page, api, t}) => {
		const {blockedId} = await fakeTwoModels(page, api);
		await page.route(MY_BUDGET, route =>
			route.fulfill({
				json: budgetStatus(
					[effectiveBudget({name: 'Rolling cap', amount: '10', spent: '10', remaining: '0', resetStrategy: 'rolling', exhausted: true, resetsAt: null})],
					[blockedId],
					'block',
				),
			}),
		);
		await page.goto('/');

		const rolling = t('settings.budgets.rolling_window');
		const notice = page.getByTestId('budget-blocked-notice');
		await expect(notice).toBeVisible();
		await expect(notice).toContainText(t('settings.budgets.composer_blocked', {reset: rolling}));

		await page.getByTestId('model-selector').click();
		const label = page.getByTestId('picker-model-budget-blocked');
		await expect(label).toHaveCount(1);
		await expect(label).toContainText(t('settings.budgets.reached_reset', {reset: rolling}));
	});

	test('the warning names the most used budget with its own reset date and can be dismissed', async ({page, api, t}) => {
		const near = '2026-05-01T00:00:00Z';
		const far = '2026-06-01T00:00:00Z';
		await page.route(MY_BUDGET, route =>
			route.fulfill({
				json: budgetStatus([
					effectiveBudget({name: 'Less used', amount: '100', spent: '91', remaining: '9', exhausted: false, resetsAt: far}),
					effectiveBudget({name: 'Most used', amount: '100', spent: '95', remaining: '5', exhausted: false, resetsAt: near}),
				]),
			}),
		);
		await page.goto('/');

		const notice = page.getByTestId('budget-warning-notice');
		await expect(notice).toBeVisible();
		const nearLabel = await resetLabel(page, api, t, near);
		const farLabel = await resetLabel(page, api, t, far);
		await expect(notice).toContainText(t('settings.budgets.composer_near_limit', {percent: '95', reset: nearLabel}));
		await expect(notice).not.toContainText(farLabel);
		await expect(page.getByTestId('budget-blocked-notice')).toHaveCount(0);

		await notice.getByRole('button', {name: t('notices.dismiss')}).click();
		await expect(notice).toHaveCount(0);
	});

	test('the sidebar budget popover shows the translated on-exceed action', async ({page, api, t}) => {
		const resetsAt = '2026-07-01T00:00:00Z';
		await page.route(MY_BUDGET, route =>
			route.fulfill({
				json: budgetStatus([effectiveBudget({name: 'Sidebar cap', amount: '10', spent: '5', remaining: '5', onExceed: 'allow', exhausted: false, resetsAt})]),
			}),
		);
		await page.goto('/');
		await page.evaluate(() => localStorage.removeItem('oxide-budget-pinned'));
		await page.reload();

		await page.getByTestId('user-menu-trigger').click();
		await page.getByRole('menu').getByTestId('budget-pin-toggle').click();
		const pinned = page.getByTestId('pinned-budget');
		await expect(pinned).toBeVisible();
		await page.keyboard.press('Escape');

		await pinned.getByTestId('budget-meter-trigger').click();
		const popover = page.getByTestId('budget-meter-popover');
		await expect(popover).toBeVisible();
		const item = popover.getByTestId('budget-popover-item');
		await expect(item).toContainText('Sidebar cap');
		await expect(item).toContainText(t('settings.budgets.on_exceed_allow'));
		await expect(popover.getByTestId('budget-usage-link')).toHaveAttribute('href', '/settings/usage');
		await expect(popover.getByTestId('budget-popover-reset')).toContainText(await resetLabel(page, api, t, resetsAt));

		await page.keyboard.press('Escape');
		await pinned.getByTestId('budget-pin-toggle').click();
		await expect(pinned).toHaveCount(0);
	});

	test('an open tab frees the blocked model once the budget resets', async ({page, api}) => {
		const {blockedId} = await fakeTwoModels(page, api);
		const reset = Date.now() + 8_000;
		await page.route(MY_BUDGET, route => {
			const over = Date.now() < reset;
			const resetsAt = new Date(over ? reset : reset + 86_400_000).toISOString();
			const budget = effectiveBudget({name: 'Daily cap', amount: '10', spent: over ? '10' : '0', remaining: over ? '0' : '10', interval: 'daily', exhausted: over, resetsAt});
			return route.fulfill({json: budgetStatus([budget], over ? [blockedId] : [], over ? 'block' : 'allow')});
		});
		await page.goto('/');

		const notice = page.getByTestId('budget-blocked-notice');
		await expect(notice).toBeVisible();
		await expect(notice).toHaveCount(0, {timeout: 20_000});
		await page.getByTestId('model-selector').click();
		await expect(page.getByTestId('picker-model')).toHaveCount(2);
		await expect(page.getByTestId('picker-model-budget-blocked')).toHaveCount(0);
	});

	test('opening the picker frees models a rolling budget no longer blocks', async ({page, api}) => {
		const {blockedId} = await fakeTwoModels(page, api);
		let over = true;
		await page.route(MY_BUDGET, route =>
			route.fulfill({
				json: budgetStatus([effectiveBudget({name: 'Rolling cap', amount: '10', spent: over ? '10' : '5', remaining: over ? '0' : '5', resetStrategy: 'rolling', exhausted: over})], over ? [blockedId] : []),
			}),
		);
		await page.goto('/');
		await expect(page.getByTestId('budget-blocked-notice')).toBeVisible();

		over = false;
		await page.getByTestId('model-selector').click();
		await expect(page.getByTestId('picker-model')).toHaveCount(2);
		await expect(page.getByTestId('picker-model-budget-blocked')).toHaveCount(0);
		await expect(page.getByTestId('budget-blocked-notice')).toHaveCount(0);
	});

	test('a turn the server refuses over budget brings up the notice and returns the text', async ({page, api, allowErrors}) => {
		allowErrors(/Stream error: budget_exceeded/);
		const {blockedId} = await fakeTwoModels(page, api);
		let refused = false;
		await page.route(MY_BUDGET, route =>
			route.fulfill({
				json: budgetStatus([effectiveBudget({name: 'Shared cap', amount: '10', spent: refused ? '10' : '5', remaining: refused ? '0' : '5', exhausted: refused})], refused ? [blockedId] : []),
			}),
		);
		await page.route(/\/api\/v1\/chats\/[^/]+\/stream$/, route => {
			refused = true;
			return route.fulfill({contentType: 'text/event-stream', body: `data: ${JSON.stringify({type: 'error', code: 'budget_exceeded', message: 'Budget exceeded for this model'})}\n\n`});
		});
		await page.goto('/');
		await expect(page.getByTestId('budget-blocked-notice')).toHaveCount(0);

		const composer = page.locator('#chat-composer-textarea');
		await composer.fill('One turn too many');
		await composer.press('Enter');
		await expect(page.getByTestId('budget-blocked-notice')).toBeVisible();
		await expect(page).toHaveURL(/\/$/);
		await expect(composer).toHaveValue('One turn too many');
	});

	test('pickers for installation settings ignore the budget of the admin', async ({page, api, t}) => {
		const adminModels = await api.get('/api/v1/admin/models?size=100');
		const ids = adminModels.items.map((model: {id: string}) => model.id);
		await page.route(MY_BUDGET, route =>
			route.fulfill({json: budgetStatus([effectiveBudget({name: 'Own cap', amount: '10', spent: '10', remaining: '0', exhausted: true})], ids, 'block')}),
		);
		await page.goto('/');
		await page.getByTestId('budget-blocked-notice').getByRole('link', {name: t('settings.budgets.view_usage')}).click();
		await expect(page).toHaveURL(/\/settings\/usage$/);
		await page.locator('a[href="/settings/admin-config"]').first().click();
		await page.getByTestId('config-tab-chat').click();
		await page.getByRole('button', {name: t('settings.admin_config.subagents_model_chat')}).click();

		await expect(page.getByTestId('picker-model').first()).toBeVisible();
		await expect(page.getByTestId('picker-model-budget-blocked')).toHaveCount(0);
		await expect(page.locator('[data-testid="picker-model"] [aria-disabled="true"]')).toHaveCount(0);
	});

	test.describe('usage page as a member', () => {
		test.use({storageState: AUTH_FILES.member});

		test('the usage page lists the active budgets with the translated on-exceed action', async ({page, api, t}) => {
			const resetsAt = '2026-08-01T00:00:00Z';
			await page.route(MY_BUDGET, route =>
				route.fulfill({
					json: budgetStatus([effectiveBudget({name: 'Member cap', amount: '10', spent: '5', remaining: '5', onExceed: 'allow', exhausted: false, resetsAt})]),
				}),
			);
			await page.goto('/settings/usage');

			const section = page.getByTestId('usage-active-budgets');
			await expect(section).toBeVisible();
			await expect(section).toContainText(t('settings.budgets.active_budgets'));
			const card = section.getByTestId('usage-budget-card');
			await expect(card).toContainText('Member cap');
			await expect(card).toContainText(t('settings.budgets.on_exceed_allow'));
			await expect(card.getByTestId('usage-budget-reset')).toContainText(await resetLabel(page, api, t, resetsAt));
		});
	});
});
