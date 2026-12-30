import {expect, open, test} from 'nsh/test';

test('native observers share reads, pause in the background and stop on disconnect', async () => {
	const app = await open('./observer.fixture.tsx', {platform: 'android', clock: {time: 1_000_000}});
	const count = () => Number(app.texts('id:reads')[0]);
	await app.clock!.fastForward(500);
	const visible = count();
	expect(visible).toBeGreaterThan(0);
	await app.setLifecycle('background');
	await app.clock!.fastForward(1000);
	expect(count()).toBe(visible);
	await app.setLifecycle('active');
	await app.clock!.fastForward(250);
	expect(count()).toBe(visible + 1);
	await app.press('id:stop');
	await app.clock!.fastForward(1000);
	expect(count()).toBe(visible + 1);
});
