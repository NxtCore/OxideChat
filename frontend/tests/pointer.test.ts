import {expect, open, test} from 'nsh/test';

test('a finger drags as a pointer does, from the first touch and beyond the element', async () => {
	const app = await open('./pointer.fixture.tsx');
	await app.drag('id:track', {x: 160, y: 40});
	const heard = app.texts().join().split(', ');
	expect(heard[0]).toBe('down 128/256');
	expect(heard.filter(line => line.startsWith('move')).length).toBeGreaterThan(5);
	expect(heard.at(-2)).toBe('move 288/256');
	expect(heard.at(-1)).toBe('up 288/256');
});
