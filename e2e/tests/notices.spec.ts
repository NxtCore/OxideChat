import {test, expect} from './support/fixtures';

const statusNotice = (providerId: string, title: string) => ({
	id: `provider_status:${providerId}`,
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
		await page.reload();
		await selectModel();
		await expect(page.getByTestId('composer-notices-toggle')).toHaveCount(0);
		await expect(page.getByTestId('composer-notice')).toHaveCount(1);
		await expect(page.getByTestId('composer-notice')).toHaveAttribute('data-level', 'critical');
	});
});
