import {test, expect} from './support/fixtures';

test('an own key goes through the limits, budget, rotate and revoke dialogs', async ({page, t, api, seed}) => {
	const name = `own-${Date.now()}`;
	const created = await api.post('/api/v1/developer/keys', {name, team_id: seed.teamId, scopes: ['inference:write'], max_concurrent_requests: 3});
	await page.goto('/developer/keys');
	const card = page.getByTestId(`key-${name}`);
	await expect(card).toContainText(t('developer.keys.concurrency', {count: 3}));
	await expect(card).toContainText(`${seed.teamName} · `);
	await expect(card).toContainText(` · ${t('developer.keys.never_used')} · `);

	await card.getByRole('button', {name: t('developer.keys.limits')}).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText(t('developer.limits.empty'))).toBeVisible();
	await dialog.getByRole('button', {name: t('developer.limits.add')}).click();
	await dialog.getByRole('button', {name: t('developer.limits.add')}).click();
	await expect(dialog.locator('input[type=number]')).toHaveCount(4);
	await dialog.locator('input[type=number]').nth(0).fill('77');
	await dialog.locator('input[type=number]').nth(1).fill('30');
	await dialog.getByRole('combobox').nth(1).click();
	await page.getByRole('option', {name: t('developer.limits.metric_tokens')}).click();
	await dialog.getByRole('button', {name: t('common.remove')}).nth(1).click();
	await expect(dialog.locator('input[type=number]')).toHaveCount(2);
	await dialog.getByRole('button', {name: t('common.save')}).click();
	await expect(page.getByText(t('developer.limits.saved'))).toBeVisible();
	await expect(dialog).toBeHidden();
	const limits = JSON.stringify(await api.get(`/api/v1/developer/keys/${created.id}/limits`));
	expect(limits).toContain('"capacity":77');
	expect(limits).toContain('"refill_period_seconds":30');
	expect(limits).toContain('"metric":"tokens"');

	await card.getByRole('button', {name: t('developer.keys.budget')}).click();
	await expect(dialog).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();

	await card.getByRole('button', {name: t('developer.keys.rotate')}).click();
	await expect(dialog.getByText(t('developer.rotate.description', {name}))).toBeVisible();
	await dialog.getByRole('button', {name: t('developer.rotate.submit')}).click();
	await expect(page.getByText(t('developer.reveal.title_rotated'))).toBeVisible();
	await expect(page.getByTestId('revealed-token')).not.toBeEmpty();
	await page.getByLabel(t('developer.reveal.confirm')).click();
	await page.getByRole('dialog').getByRole('button', {name: t('common.close')}).first().click();
	await expect(dialog).toBeHidden();

	const active = page.getByTestId(`key-${name}`).filter({has: page.getByRole('button', {name: t('developer.keys.revoke')})}).first();
	await active.getByRole('button', {name: t('developer.keys.revoke')}).click();
	await expect(dialog.getByText(t('developer.revoke.description', {name}))).toBeVisible();
	await dialog.getByRole('button', {name: t('common.cancel')}).click();
	await expect(dialog).toBeHidden();
	await active.getByRole('button', {name: t('developer.keys.revoke')}).click();
	await dialog.getByRole('button', {name: t('developer.keys.revoke')}).click();
	await expect(page.getByText(t('developer.keys.revoked'), {exact: true}).first()).toBeVisible();
	await expect(dialog).toBeHidden();
});

test('a team admin creates and revokes a service key', async ({page, t, api, seed}) => {
	await api.put(`/api/v1/admin/teams/${seed.teamId}/members/${seed.adminId}/role`, {role: 'admin'});
	const name = `svc-${Date.now()}`;
	await page.goto('/developer/keys');
	const team = page.getByTestId('team-keys');
	await team.getByRole('button', {name: t('developer.service.create')}).first().click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText(t('developer.service.create_title'))).toBeVisible();
	await dialog.locator('#key-name').fill(name);
	const expiry = dialog.locator('#key-expiry');
	const submit = dialog.getByRole('button', {name: t('developer.create.submit')});
	await expiry.focus();
	await page.keyboard.type('12');
	await page.keyboard.press('Tab');
	await expect(submit).toBeDisabled();
	await expect(dialog.getByText(t('common.invalid_date'))).toBeVisible();
	await expiry.fill('2035-12-31T09:00');
	await expect(submit).toBeEnabled();
	await expiry.fill('');
	await expect(submit).toBeEnabled();
	await expiry.fill('2035-12-31T09:00');
	const request = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/v1/developer/keys'));
	await submit.click();
	expect((await request).postDataJSON().expires_at).toBe('2035-12-31T09:00:00.000Z');
	await expect(page.getByText(t('developer.reveal.title_created'))).toBeVisible();
	await page.getByLabel(t('developer.reveal.confirm')).click();
	await page.getByRole('dialog').getByRole('button', {name: t('common.close')}).first().click();
	const card = page.getByTestId(`team-key-${name}`);
	await expect(card).toContainText(t('developer.service.badge'));
	await expect(card).toContainText(t('developer.service.owner_team'));
	await card.getByRole('button', {name: t('developer.keys.limits')}).click();
	await expect(dialog.getByText(t('developer.limits.empty'))).toBeVisible();
	await dialog.getByRole('button', {name: t('common.cancel')}).click();
	await card.getByRole('button', {name: t('developer.keys.revoke')}).click();
	await dialog.getByRole('button', {name: t('developer.keys.revoke')}).click();
	await expect(page.getByText(t('developer.keys.revoked'), {exact: true}).first()).toBeVisible();
	await expect(dialog).toBeHidden();
});

test('an admin edits team limits', async ({page, t, seed}) => {
	await page.goto('/developer/gateway-admin');
	const row = page.getByRole('row').filter({hasText: seed.teamName}).first();
	await page.getByRole('tab', {name: t('developer.admin.tabs.teams')}).click();
	await row.getByRole('button', {name: t('developer.admin.teams.edit_limits')}).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', {name: t('developer.limits.add')}).click();
	await dialog.locator('input[type=number]').nth(1).fill('5000');
	await dialog.locator('textarea').fill('e2e');
	await dialog.getByRole('button', {name: t('common.save')}).click();
	await expect(page.getByText(t('developer.admin.teams.limits_saved'))).toBeVisible();
	await expect(row).toContainText(t('developer.admin.teams.limit_summary', {rules: 1, cap: '–'}));
});
