import {test, expect} from './support/fixtures';
import {LLM, ADMIN, MEMBER} from './support/constants';

test.describe('interactive UI answers', () => {
	test('admin configures central scope, streams interactive components, persists state across reload, blocks unknown tags, and sends actions back to model', async ({page, api, seed, t, tDe, allowErrors}) => {
		test.skip(!LLM.isMock, 'requires the mock LLM stand-in');

		try {
			// Enable interactive UI centrally via Settings → Configuration → Chat (picker by provider/model)
			await page.goto('/settings/admin-config?tab=chat');
			const picker = page.getByTestId('config-interactive-ui-targets');
			await expect(picker).toBeVisible();
			await picker.getByTestId('config-interactive-ui-targets-add').click();
			await page.getByTestId('config-interactive-ui-targets-filter-provider').click();
			await page.getByTestId(`config-interactive-ui-targets-option-provider:${seed.providerId}`).click();
			await page.keyboard.press('Escape');
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByText(t('settings.admin_config.save_success')).first()).toBeVisible();

			await page.goto('/');
			await page.getByTestId('model-selector').click();
			await page.getByPlaceholder(t('chat.model_selector.search_models')).fill(seed.model.displayName);
			await page.getByTestId('picker-model').filter({hasText: seed.model.publicId}).first().click();

			const composer = page.locator('textarea').first();
			await composer.fill('INTERACTIVE_DEMO');
			await composer.press('Enter');

			const uiRoot = page.getByTestId('interactive-ui').first();
			await expect(uiRoot).toBeVisible({timeout: 15_000});
			await expect(uiRoot.getByTestId('interactive-card')).toBeVisible();
			await expect(uiRoot.getByTestId('interactive-chart')).toBeVisible();
			await expect(uiRoot.getByTestId('interactive-table')).toBeVisible();
			await expect(page.getByTestId('composer-stop')).toBeHidden({timeout: 15_000});

			// Unknown components never render and scripts never run
			await expect(page.getByText('SHOULD_NOT_RENDER')).toHaveCount(0);
			const card = uiRoot.getByTestId('interactive-card');
			await expect(card.locator('strong')).toContainText('Markdown inside the card');
			await expect(card.locator('a[href="https://example.com/"]')).toHaveCount(1);
			await expect(card.locator('a[href^="javascript:" i], [onerror], img[src="invalid"]')).toHaveCount(0);
			const pwned = await page.evaluate(() => Boolean((window as any).__pwned));
			expect(pwned).toBe(false);

			// Local state interactions update computed metrics with no new model message
			const metrics = uiRoot.getByTestId('interactive-metric-value');
			await expect(metrics.nth(0)).toHaveText('100');
			await expect(metrics.nth(1)).toHaveText('1');

			const assistantMessages = page.locator('[data-testid="message"][data-role="assistant"]');
			await expect(assistantMessages).toHaveCount(1);

			await page.route('**/ui-state', route => route.fulfill({status: 400, json: {}}), {times: 1});
			await uiRoot.getByTestId('interactive-checkbox-includeTax').click();
			await expect(metrics.nth(0)).toHaveText('120');
			await expect(page.getByRole('alert').filter({hasText: t('chat.interactive_ui.save_failed')})).toBeVisible();
			await expect(page.getByTestId('interactive-retry')).toBeVisible();

			let release!: () => void;
			const hold = new Promise<void>(resolve => {
				release = resolve;
			});
			const saves: number[] = [];
			await page.route('**/ui-state', async route => {
				saves.push(route.request().postDataJSON().ui_state.count);
				if (saves.length === 1) await hold;
				await route.continue();
			});
			await page.getByTestId('interactive-retry').click();
			await expect.poll(() => saves.length).toBe(1);
			const addStepBtn = uiRoot.getByTestId('interactive-button').filter({hasText: 'Add step'});
			await addStepBtn.click();
			await addStepBtn.click();
			await expect(metrics.nth(1)).toHaveText('3');
			await expect(assistantMessages).toHaveCount(1);
			const stateSaved = page.waitForResponse(res => res.url().includes('/ui-state') && res.request().postDataJSON().ui_state.count === 3 && res.ok());
			release();

			// Reload keeps the saved component state
			await stateSaved;
			expect(saves).toEqual([undefined, 3]);
			await api.patch('/api/v1/users/@me/preferences', {language: 'de'});
			await page.reload();
			const reloadedUi = page.getByTestId('interactive-ui').first();
			await expect(reloadedUi).toBeVisible({timeout: 15_000});
			await expect(reloadedUi.getByTestId('interactive-metric-value').nth(0)).toHaveText('120');
			await expect(reloadedUi.getByTestId('interactive-metric-value').nth(1)).toHaveText('3');

			await reloadedUi.getByTestId('interactive-button-details').click();
			await expect(page.getByTestId('interactive-preview')).toHaveText('Explain the selected plan');
			await page.getByTestId('interactive-cancel').click();
			await expect(assistantMessages).toHaveCount(1);
			await reloadedUi.getByTestId('interactive-button-apply_plan').click();
			await expect(page.getByTestId('interactive-preview')).toContainText(`**includeTax**: ${tDe('chat.interactive_ui.yes')}`);
			await expect(assistantMessages).toHaveCount(1);
			await page.getByTestId('interactive-confirm').click();
			await expect(assistantMessages).toHaveCount(2, {timeout: 15_000});
			await expect(assistantMessages.nth(1)).toContainText('Mock reply: Apply plan');
			await expect(assistantMessages.nth(1)).toContainText(`includeTax: ${tDe('chat.interactive_ui.yes')}`);
			await expect(assistantMessages.nth(1)).toContainText('3');
			await expect(page.getByTestId('composer-stop')).toBeHidden();

			await api.put('/api/v1/admin/config/interactive-ui/assignments', {targets: []});
			allowErrors(/inline event handler/);
			await page.reload();
			await expect(assistantMessages).toHaveCount(2);
			await expect(uiRoot).toHaveCount(0);
			await expect(assistantMessages.first()).toContainText('Here is your interactive budget planner');
			await expect(assistantMessages.first().locator('[onerror], script')).toHaveCount(0);
			expect(await page.evaluate(() => Boolean((window as any).__pwned))).toBe(false);
			await composer.fill('Echo this\n<Button label="More" prompt="Explain" />');
			await composer.press('Enter');
			await expect(assistantMessages.nth(2)).toContainText('Mock reply');
			await expect(page.getByTestId('composer-stop')).toBeHidden();
			await expect(uiRoot).toHaveCount(0);

			await api.put('/api/v1/admin/config/interactive-ui/assignments', {targets: [{kind: 'model', id: seed.model.id}]});
			await page.reload();
			await expect(assistantMessages).toHaveCount(3);
			await expect(assistantMessages.first().getByTestId('interactive-card')).toBeVisible();
			await expect(assistantMessages.first().getByTestId('interactive-metric-value').nth(1)).toHaveText('3');
			await expect(assistantMessages.nth(2).getByTestId('interactive-ui')).toHaveCount(0);
		} finally {
			await api.patch('/api/v1/users/@me/preferences', {language: null});
			await api.patch('/api/v1/admin/config', {interactive_ui: {all_models: false}});
			await api.put('/api/v1/admin/config/interactive-ui/assignments', {targets: []});
		}
	});

	test('renders and updates quick-win widgets, table search, chart switcher, study widgets, and diagram', async ({page, api, seed, t}) => {
		test.skip(!LLM.isMock, 'requires the mock LLM stand-in');

		try {
			await api.patch('/api/v1/admin/config', {interactive_ui: {all_models: true}});

			await page.goto('/');
			await page.getByTestId('model-selector').click();
			await page.getByPlaceholder(t('chat.model_selector.search_models')).fill(seed.model.displayName);
			await page.getByTestId('picker-model').filter({hasText: seed.model.publicId}).first().click();

			const composer = page.locator('textarea').first();
			await composer.fill('INTERACTIVE_WIDGETS_DEMO');
			await composer.press('Enter');

			const uiRoot = page.getByTestId('interactive-ui').first();
			await expect(uiRoot).toBeVisible({timeout: 15_000});
			await expect(page.getByTestId('composer-stop')).toBeHidden({timeout: 15_000});

			await expect(uiRoot.getByTestId('interactive-callout')).toHaveCount(0);
			await uiRoot.getByTestId('interactive-switch-showExtra').click();
			await expect(uiRoot.getByTestId('interactive-callout')).toBeVisible();

			await uiRoot.getByTestId('interactive-accordion-trigger').click();
			await expect(uiRoot.getByText('Answer text')).toBeVisible();
			await expect(uiRoot.getByTestId('interactive-timeline')).toBeVisible();
			await expect(uiRoot.getByTestId('interactive-timeline-step')).toHaveCount(2);

			await uiRoot.getByTestId('interactive-segmented-option-yearly').click();
			const stateSaved = page.waitForResponse(res => res.url().includes('/ui-state') && res.request().method() === 'PUT' && res.status() === 200);
			await uiRoot.getByTestId('interactive-choice-cheap').click();
			await uiRoot.getByTestId('interactive-checklist-item-step2').click();
			await stateSaved;

			await uiRoot.getByTestId('interactive-quiz-option-1').click();
			await expect(uiRoot.getByText(t('chat.interactive_ui.quiz_correct'))).toBeVisible();
			await uiRoot.getByTestId('interactive-quiz-finish').click();
			await expect(uiRoot.getByTestId('interactive-quiz-score')).toBeVisible();

			await uiRoot.getByTestId('interactive-flashcard-surface').click();
			await expect(uiRoot.getByText('Hypertext Transfer Protocol')).toBeVisible();
			await uiRoot.getByTestId('interactive-flashcard-known').click();
			await expect(uiRoot.getByText('1 / 2')).toBeVisible();

			await uiRoot.getByTestId('interactive-table-search').fill('Zeta');
			await expect(uiRoot.getByTestId('interactive-table')).toContainText('Zeta');
			await expect(uiRoot.getByTestId('interactive-table')).not.toContainText('Alpha');

			await uiRoot.getByTestId('interactive-chart').first().getByTestId('interactive-chart-type-line').click();
			await expect(uiRoot.getByTestId('interactive-diagram')).toBeVisible();
			await expect(uiRoot.getByTestId('interactive-chart')).toHaveCount(2);

			await page.reload();
			const reloadedUi = page.getByTestId('interactive-ui').first();
			await expect(reloadedUi).toBeVisible({timeout: 15_000});
			await expect(reloadedUi.getByTestId('interactive-choice-cheap')).toHaveAttribute('aria-checked', 'true');
			await expect(reloadedUi.getByTestId('interactive-checklist-item-step2').locator('[role="checkbox"]')).toHaveAttribute('data-state', 'checked');
		} finally {
			await api.patch('/api/v1/admin/config', {interactive_ui: {all_models: false}});
		}
	});
});

test('a queued card edit cannot retry under a later account', async ({browser, api, baseURL, t, seed}) => {
	test.skip(!LLM.isMock, 'requires the mock LLM stand-in');
	const context = await browser.newContext({baseURL, storageState: {cookies: [], origins: []}});
	const release = Promise.withResolvers<void>();
	try {
		await api.patch('/api/v1/admin/config', {interactive_ui: {all_models: true}});
		const login = await context.request.post('/api/v1/auth/login', {data: {email: ADMIN.email, password: ADMIN.password}});
		expect(login.ok()).toBe(true);
		const page = await context.newPage();
		await page.goto('/');
		await page.getByTestId('model-selector').click();
		await page.getByPlaceholder(t('chat.model_selector.search_models')).fill(seed.model.displayName);
		await page.getByTestId('picker-model').filter({hasText: seed.model.publicId}).first().click();
		const composer = page.locator('textarea').first();
		await composer.fill('INTERACTIVE_DEMO');
		await composer.press('Enter');
		const checkbox = page.getByTestId('interactive-checkbox-includeTax').first();
		await expect(checkbox).toBeVisible();
		await expect(page.getByTestId('composer-stop')).toHaveCount(0);
		let saves = 0;
		await page.route('**/ui-state', async route => {
			saves++;
			await release.promise;
			await route.fulfill({status: 200, json: {}});
		});
		await checkbox.click();
		await expect.poll(() => saves).toBe(1);
		await checkbox.click();
		await page.getByTestId('user-menu-trigger').click();
		await page.getByText(t('sidebar.logout')).click();
		await expect(page).toHaveURL(/\/auth\/login/);
		await page.getByLabel(t('auth.login.email')).fill(MEMBER.email);
		await page.getByLabel(t('auth.login.password')).fill(MEMBER.password);
		await page.getByRole('button', {name: t('auth.login.submit')}).click();
		await expect(page.getByTestId('model-selector')).toBeVisible();
		const completed = page.waitForResponse('**/ui-state');
		release.resolve();
		await (await completed).finished();
		await page.waitForLoadState('networkidle');
		expect(saves).toBe(1);
	} finally {
		release.resolve();
		await context.close();
		await api.patch('/api/v1/admin/config', {interactive_ui: {all_models: false}});
	}
});
