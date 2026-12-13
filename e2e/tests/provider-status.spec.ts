import {test, expect} from './support/fixtures';

test.describe('provider status', () => {
	test('the composer shows what the selected provider status page reports until it is dismissed', async ({page, t, seed}) => {
		await page.route('**/api/v1/providers/status', route =>
			route.fulfill({
				json: [
					{
						provider_id: seed.providerId,
						status: {
							level: 'partial_outage',
							incidents: [{name: 'Elevated error rates', level: 'partial_outage', url: 'https://status.example.com/incidents/1'}],
							page_url: 'https://status.example.com',
							fetched_at: new Date().toISOString(),
						},
					},
				],
			}),
		);

		await page.goto('/');
		await page.getByTestId('model-selector').click();
		await page.getByPlaceholder(t('chat.model_selector.search_models')).fill(seed.model.displayName);
		await page.getByText(seed.model.displayName, {exact: true}).last().click();

		const notice = page.getByTestId('provider-status-notice');
		await expect(notice).toHaveAttribute('data-level', 'partial_outage');
		await expect(notice).toContainText('Elevated error rates');
		await expect(notice.getByRole('link', {name: t('chat.provider_status.view')})).toHaveAttribute('href', 'https://status.example.com/incidents/1');

		await notice.getByRole('button', {name: t('chat.provider_status.dismiss')}).click();
		await expect(notice).toBeHidden();
	});
});
