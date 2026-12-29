import {expect, open, test, type LayoutTreeNode} from 'nsh/test';

test('the full trace follows a live thought and folds when the answer starts', async () => {
	const app = await open('./activity.fixture.tsx', {platform: 'android'});
	const trace = () => app.layout('id:activity-prose');
	expect(trace()).not.toBe(null);
	await app.press('id:more');
	await app.waitFor('text:First thought more');
	await app.press('id:reasoning-toggle');
	await app.press('id:more');
	await app.wait(100);
	expect(trace()).toBe(null);
	await app.press('id:reasoning-toggle');
	await app.press('id:more');
	await app.waitFor('text:First thought more more more');
	await app.press('id:answer');
	expect(trace()).toBe(null);
	await app.press('id:reasoning-toggle');
	await app.press('id:finish');
	expect(app.texts()).toContain('First thought more more more');
});

test('a thought after a tool opens while running', async () => {
	const app = await open('./activity.fixture.tsx', {platform: 'android'});
	await app.press('id:tool');
	expect(app.layout('id:activity-prose')).not.toBe(null);
	await app.press('id:finish');
	expect(app.layout('id:activity-prose')).toBe(null);
});

test('the arrow is centered on the same row as the title and elapsed time', async () => {
	const app = await open('./activity.fixture.tsx', {platform: 'android'});
	const row = app.layout('id:reasoning-toggle')!;
	const children = (nodes: LayoutTreeNode[]): LayoutTreeNode[] => nodes.flatMap(node => (node.testID === 'reasoning-toggle' ? node.children : children(node.children)));
	const labels = children(app.layoutTree()).filter(node => node.type === 'text' || node.type === 'image');
	expect(labels.length).toBe(3);
	for (const node of labels) expect(Math.abs(node.frame.y + node.frame.height / 2 - row.y - row.height / 2)).toBeLessThan(1.1);
});

test('live and saved thoughts use small muted text with paragraph spacing', async () => {
	const app = await open('./activity.fixture.tsx', {platform: 'android'});
	await app.press('id:paragraph');
	await app.waitFor('text:Second thought');
	function checkThought() {
		const thought = app.spanStyle('text:Second thought');
		expect(thought.fontSize).toBe(14);
		expect(thought.lineHeight).toBeCloseTo(22.4, 1);
		expect(thought.color).toBe(app.spanStyle('text:Muted').color);
		const first = app.layout('text:First thought')!;
		expect(app.layout('text:Second thought')!.y - first.y - first.height).toBeGreaterThan(5);
	}
	checkThought();
	await app.press('id:answer');
	await app.press('id:finish');
	await app.press('id:reasoning-toggle');
	checkThought();
});

test('nested prose preserves the innermost text', async () => {
	const app = await open('./activity.fixture.tsx', {platform: 'android'});
	await app.waitFor('text:Nested');
});

test('the text after a tool follows streamed updates and survives completion', async () => {
	const app = await open('./activity.fixture.tsx', {platform: 'android'});
	await app.press('id:tool');
	await app.press('id:part');
	await app.waitFor('text:Partial');
	await app.press('id:append');
	await app.waitFor('text:Partial reply');
	await app.press('id:finish');
	expect(app.texts()).toContain('Partial reply');
});

test('a stream mirrored into content parts parses its Markdown only once', async () => {
	const app = await open('./activity.fixture.tsx', {platform: 'android'});
	await app.press('id:plain');
	await app.waitFor('text:A plain reply');
	expect(app.texts('id:renders')).toEqual(['1']);
});
