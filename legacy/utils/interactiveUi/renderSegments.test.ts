import {expect, test} from 'bun:test';
import {createSegmentRenderer} from './renderSegments';

test('completed cards reuse parsed nodes across frames and highlighting updates', () => {
	let revision = 0;
	let renders = 0;
	const render = createSegmentRenderer(() => String(++renders), text => [text], () => revision);
	const text = 'Plan\n\n<Card title="Plan">Cost</Card>';
	const first = render(text, false, 'part-1');
	const card = first.find(segment => segment.type === 'ui');
	expect(card).toBeDefined();
	for (let frame = 0; frame < 50; frame++) {
		render(String(frame), true, 'part-3');
		expect(render(text, false, 'part-1')).toBe(first);
	}
	expect(renders).toBe(1);
	revision++;
	const next = render(text, false, 'part-1');
	expect(next).not.toBe(first);
	expect(next.find(segment => segment.type === 'ui')?.nodes).toBe(card?.nodes);
	expect(renders).toBe(2);
	expect(render('updated', false, 'part-1')[0]?.type).toBe('markdown');
});
