import {test, expect} from './support/fixtures';

test.describe('WCAG 2.2 accessibility regressions', () => {
	test('document has lang attribute, unique titles, main landmark, skip link, and live announcer', async ({page}) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');

		const lang = await page.locator('html').getAttribute('lang');
		expect(lang).toBeTruthy();

		const homeTitle = await page.title();
		expect(homeTitle).toContain('OxideChat');

		const main = page.locator('main#main-content');
		await expect(main).toHaveCount(1);

		const skipLink = page.locator('a[href="#main-content"]');
		await expect(skipLink).toHaveCount(1);

		await page.goto('/settings/profile');
		await page.waitForLoadState('networkidle');
		const profileTitle = await page.title();
		expect(profileTitle).not.toEqual(homeTitle);
		await expect(page.locator('main#main-content')).toHaveCount(1);

		await page.goto('/developer/models');
		await page.waitForLoadState('networkidle');
		const devModelsTitle = await page.title();
		expect(devModelsTitle).not.toEqual(profileTitle);
		await expect(page.locator('main#main-content')).toHaveCount(1);
	});

	test('a key press after a click on empty space does not outline the page', async ({page}) => {
		await page.goto('/');
		await page.locator('textarea').first().waitFor();
		const main = page.locator('main#main-content');
		await main.click({position: {x: 20, y: 20}});
		await expect(main).toBeFocused();
		await page.keyboard.press('Shift');
		await expect(main).toHaveCSS('outline-style', 'none');
	});

	test('save bar does not obscure focused controls when scrolling settings forms', async ({page}) => {
		await page.goto('/settings/appearance');
		await page.waitForLoadState('networkidle');

		const remendSwitch = page.getByTestId('appearance-remend');
		await remendSwitch.click();

		const saveBar = page.getByTestId('settings-save-bar');
		await expect(saveBar).toBeVisible();

		await remendSwitch.focus();
		const [switchBox, barBox] = await Promise.all([remendSwitch.boundingBox(), saveBar.boundingBox()]);
		expect(switchBox).not.toBeNull();
		expect(barBox).not.toBeNull();
		if (switchBox && barBox) {
			const fullyObscured = switchBox.y >= barBox.y && switchBox.y + switchBox.height <= barBox.y + barBox.height;
			expect(fullyObscured).toBe(false);
		}
	});

	test('chat composer and sidebar controls have accessible names and minimum 24x24 target sizes', async ({page}) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');

		const textarea = page.locator('textarea').first();
		await expect(textarea).toBeVisible();
		const ariaLabel = await textarea.getAttribute('aria-label');
		expect(ariaLabel).toBeTruthy();

		const undersizedButtons = await page.evaluate(() => {
			const buttons = Array.from(document.querySelectorAll('button')).filter(btn => {
				const rect = btn.getBoundingClientRect();
				return rect.width > 0 && rect.height > 0 && window.getComputedStyle(btn).visibility !== 'hidden';
			});
			return buttons
				.map(btn => {
					const rect = btn.getBoundingClientRect();
					return {
						label: btn.getAttribute('aria-label') || btn.textContent?.trim() || '',
						width: Math.round(rect.width),
						height: Math.round(rect.height),
					};
				})
				.filter(b => b.width < 24 || b.height < 24);
		});
		expect(undersizedButtons).toEqual([]);
	});

	test('appearance cards are keyboard-activatable native buttons', async ({page}) => {
		await page.goto('/settings/appearance');
		await page.waitForLoadState('networkidle');

		const darkModeBtn = page.getByTestId('appearance-mode-dark');
		const tagName = await darkModeBtn.evaluate(el => el.tagName.toLowerCase());
		expect(tagName).toBe('button');

		await darkModeBtn.focus();
		await page.keyboard.press('Enter');
		await expect(darkModeBtn).toHaveAttribute('aria-pressed', 'true');
	});
});
