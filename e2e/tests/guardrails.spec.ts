import type {Page} from '@playwright/test';
import {test, expect} from './support/fixtures';
import {uniqueName} from './support/gateway';

async function pickModel(page: Page, t: (key: string) => string, displayName: string) {
	await page.getByTestId('model-selector').click();
	const search = page.getByPlaceholder(t('chat.model_selector.search_models'));
	await search.fill(displayName);
	await page.getByText(displayName, {exact: true}).last().click();
	await expect(search).toBeHidden();
}

test.describe('guardrails', () => {
	test('a rule built from a template is tested, enforced, blocks a chat message and shows up in the events', async ({page, t, api, seed}) => {
		const name = uniqueName('Marker rule');
		let ruleId: string | undefined;
		try {
			await page.goto('/settings/guardrails');
			await page.getByTestId('guard-rule-create').click();
			await expect(page).toHaveURL(/\/settings\/guardrails\/new$/);

			await expect(page.getByTestId('guard-panel-check')).toBeVisible();
			await page.getByTestId('guard-template-credentials').click();
			await expect(page.getByTestId('guard-rule-name')).toHaveValue(t('guard.templates.credentials.name'));
			await page.getByTestId('guard-rule-name').fill(name);
			await page.getByTestId('guard-policy-edit').click();
			await page.getByTestId('guard-policy').fill('it contains the exact word BLOCKME.');
			const examples = page.getByTestId('guard-positive-examples-item');
			const before = await examples.count();
			await page.getByTestId('guard-positive-examples-input').fill('Please BLOCKME');
			await page.getByTestId('guard-positive-examples-input').press('Enter');
			await expect(examples).toHaveCount(before + 1);
			await page.getByTestId('guard-check-model').getByRole('button').first().click();
			await page.getByPlaceholder(t('chat.model_selector.search_models')).last().fill(seed.model.displayName);
			await page.getByText(seed.model.displayName, {exact: true}).last().click();
			await expect(page.getByTestId('flow-node-check')).toContainText('BLOCKME');
			await expect(page.getByTestId('guard-context-messages')).toHaveValue('3');
			await page.getByTestId('guard-context-messages').fill('5');

			await page.getByTestId('guard-test-toggle').click();
			await page.getByTestId('guard-test-prompt').fill('Please BLOCKME right now');
			await page.getByTestId('guard-test-run').click();
			await expect(page.getByTestId('guard-test-outcome')).toHaveAttribute('data-action', 'block', {timeout: 30_000});
			await expect(page.getByTestId('guard-test-result')).toHaveAttribute('data-matched', 'true');

			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByText(t('guard.settings.editor.saved')).first()).toBeVisible();
			await expect(page).toHaveURL(/\/settings\/guardrails\/[0-9a-f-]{36}\?step=source$/);
			ruleId = new URL(page.url()).pathname.split('/').pop();
			const created = await api.get(`/api/v1/admin/guard/rules/${ruleId}`);
			expect(created.mode).toBe('monitor');
			expect(created.flow.nodes.map((node: {type: string}) => node.type)).toEqual(['decision', 'block', 'pass', 'block']);
			expect(created.flow.nodes[0].context_messages).toBe(5);
			await expect(page.getByTestId('guard-targets')).toBeVisible();

			await page.getByTestId('guard-target-model').getByRole('button').first().click();
			await page.getByPlaceholder(t('chat.model_selector.search_models')).last().fill(seed.model.displayName);
			await page.getByText(seed.model.displayName, {exact: true}).last().click();
			await expect(page.getByTestId('guard-targets')).toContainText(seed.model.displayName);
			const forModel = await api.get(`/api/v1/admin/guard/rules/${ruleId}/assignments`);
			expect(forModel.targets).toMatchObject([{kind: 'model', label: seed.model.displayName}]);
			await api.put(`/api/v1/admin/guard/rules/${ruleId}/assignments`, {targets: [{kind: 'user', id: seed.adminId}]});

			await page.getByTestId('flow-edit-match').click();
			await page.getByTestId('guard-mode-enforce').click();
			await page.getByTestId('settings-save-bar-save').click();
			await expect.poll(async () => (await api.get(`/api/v1/admin/guard/rules/${ruleId}`)).mode).toBe('enforce');

			await page.goto('/settings/guardrails');
			const card = page.locator(`[data-testid="guard-rule-card"][data-rule-name="${name}"]`);
			await expect(card.getByTestId('guard-rule-mode')).toHaveText(t('guard.settings.mode.enforce'));
			await expect(card.getByTestId('guard-rule-sentence')).toContainText('BLOCKME');

			await page.goto('/');
			await pickModel(page, t, seed.model.displayName);
			const composer = page.locator('textarea').first();
			await composer.fill('Hello BLOCKME');
			await composer.press('Enter');
			const notice = page.getByTestId('message-guard-blocked');
			await expect(notice).toBeVisible({timeout: 60_000});
			await expect(notice).toContainText(t('chat.guard_blocked_title'));
			await expect(notice).toContainText(t('guard.blocked'));

			await page.goto('/settings/guardrails?tab=events');
			const row = page.getByTestId('guard-event-row').first();
			await expect(row).toHaveAttribute('data-matched', 'true');
			await expect(row.getByTestId('guard-event-action')).toHaveText(t('guard.settings.events.action.block'));
			await expect(row).not.toContainText('Hello BLOCKME');
		} finally {
			if (ruleId) await api.delete(`/api/v1/admin/guard/rules/${ruleId}`);
		}
	});
});
