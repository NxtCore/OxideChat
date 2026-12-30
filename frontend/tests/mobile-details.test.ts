import {expect, open, test} from 'nsh/test';

const mobile = () => open('./mobile-details.fixture.tsx', {platform: 'android', width: 340, height: 780});

test('tapping generation information reveals token counts', async () => {
	const app = await mobile();
	await app.press('id:message-action-info');
	expect(app.texts()).toContain('123');
	await app.back();
	await app.waitUntil(() => !app.layout('id:message-details'));
});

test('the profile copy button fits inside the card', async () => {
	const app = await mobile();
	await app.press('text:Profile');
	const copy = app.layout('label:common.copy User ID')!;
	const id = app.layout('text:550e8400-e29b-41d4-a716-446655440000')!;
	const card = app.layout('id:profile-card')!;
	expect(copy.x + copy.width).toBeLessThan(card.x + card.width);
	expect(copy.clipped).toBe(false);
	expect(id.x + id.width).toBeLessThan(copy.x);
	await app.press('label:common.copy User ID');
	expect(app.texts()).toContain('copied 550e8400-e29b-41d4-a716-446655440000');
});

test('the custom calendar fits on a phone', async () => {
	const app = await mobile();
	await app.press('text:Calendar');
	await app.press('id:analytics-date-filter');
	await app.press('text:Custom');
	const calendar = app.layout('id:analytics-calendar')!;
	expect(calendar.x + calendar.width).toBeLessThan(341);
	expect(calendar.x).toBeGreaterThan(-1);
	expect(app.texts()).toContain('›');
	await app.press('text:Custom');
	expect(app.layout('id:analytics-calendar')).toBe(null);
	await app.press('text:Custom');
	await app.press('text:13');
	await app.press('text:17');
	await app.waitUntil(() => !app.layout('id:analytics-calendar'));
	expect(app.texts()).toContain('Custom');
});

test('tapping the usage chart reveals its values', async () => {
	const app = await mobile();
	await app.press('text:Chart');
	await app.waitFor('id:request-chart');
	await app.press('id:request-chart');
	expect(app.texts()).toContain('432');
	await app.press('id:request-chart');
	expect(app.texts()).not.toContain('432');
});

test('a mouse can still hover a usage chart and leave to dismiss it', async () => {
	const app = await open('./mobile-details.fixture.tsx', {platform: 'windows', width: 1024, height: 768});
	await app.press('text:Chart');
	await app.waitFor('id:request-chart');
	await app.hover('id:request-chart');
	expect(app.texts()).toContain('432');
	await app.hover('text:Profile');
	expect(app.layout('id:chart-details')).toBe(null);
});

for (const name of ['Token', 'Stacked', 'Horizontal']) {
	test('a tap on the ' + name + ' chart shows the selected value', async () => {
		const app = await mobile();
		await app.press('text:' + name);
		await app.waitFor('id:' + name.toLowerCase() + '-chart');
		await app.press('id:' + name.toLowerCase() + '-chart');
		expect(app.texts()).toContain('171');
		const details = app.layout('id:chart-details')!;
		expect(details.clipped).toBe(false);
		expect(details.x + details.width).toBeLessThan(341);
		await app.press('id:' + name.toLowerCase() + '-chart');
		expect(app.layout('id:chart-details')).toBe(null);
	});
}

test('the usage table uses localized controls and column headings', async () => {
	const app = await mobile();
	await app.press('text:Chart');
	await app.waitFor('id:request-chart');
	await app.press('text:Als Tabelle anzeigen');
	expect(app.texts()).toContain('Zeitraum');
	expect(app.texts()).toContain('Anfragen');
	expect(app.texts()).toContain('Als Diagramm anzeigen');
});
