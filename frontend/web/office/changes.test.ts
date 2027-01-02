import {expect, test} from 'bun:test';
import {applyChanges, changes, findText, maskFields, place, withoutRepeated} from './changes';

/** What Word would mark: `[old|new]` for each change. */
function marked(before: string, after: string, match?: 'exact' | 'similar' | 'any-case') {
	const all = changes(before, after, match);
	expect(match ? '' : applyChanges(before, all)).toBe(match ? '' : after);
	return all.toReversed().reduce((text, {start, end, text: added}) => `${text.slice(0, start)}[${text.slice(start, end)}|${added}]${text.slice(end)}`, before);
}

test('only the changed words are marked', () => {
	expect(marked('Payment is due in 30 days.', 'Payment is due in 14 days.')).toBe('Payment is due in [30|14] days.');
	expect(marked('Report lost cards within one day.', 'Report lost cards within two hours.')).toBe('Report lost cards within [one day|two hours].');
	expect(marked('The goods arrive.', 'The ordered goods arrive.')).toBe('The [|ordered ]goods arrive.');
	expect(marked('The same.', 'The same.')).toBe('The same.');
	expect(marked('Old', '')).toBe('[Old|]');
});

test('words between two changes stay untouched, so their formatting and links survive', () => {
	expect(marked('Register on our recall page before 1 June.', 'Sign up on our recall page by 15 June.')).toBe(
		'[Register|Sign up] on our recall page [before 1|by 15] June.'
	);
});

test('a rewritten text is one change', () => {
	const before = 'The room holds many people and the doors close at eight in the evening.';
	expect(changes(before, 'Visitors leave the building by eight.')).toHaveLength(1);
});

test('very long texts are still compared', () => {
	const before = 'word '.repeat(4_000);
	const after = `Start ${'other '.repeat(4_000)}`;
	expect(applyChanges(before, changes(before, after))).toBe(after);
});

test('added words lean on the word next to them', () => {
	const at = (before: string, after: string) => place(before, changes(before, after)[0]!);
	expect(at('The goods.', 'The new goods.')).toEqual({start: 0, end: 3, text: ' new', at: 'End'});
	expect(at('goods', 'The goods')).toEqual({start: 0, end: 5, text: 'The ', at: 'Start'});
	expect(at('Name: ', 'Name: Ada')).toEqual({start: 0, end: 6, text: 'Ada', at: 'End'});
	expect(at('Pay in 30 days', 'Pay in 14 days')).toEqual({start: 7, end: 9, text: '14', at: 'Replace'});
});

test('the old text is found as a model types it', () => {
	const text = 'The supplier’s goods – all of them – are “new”. The end.';
	expect(findText(text, 'goods')).toEqual({start: 15, end: 20, match: 'exact'});
	expect(findText(text, "supplier's goods - all")).toEqual({start: 4, end: 26, match: 'similar'});
	expect(findText(text, 'THE END')).toMatchObject({start: 48, match: 'any-case'});
	expect(() => findText(text, 'The')).toThrow('2 times');
	expect(() => findText(text, 'buyer')).toThrow('does not contain');
	expect(() => findText(text, '  ')).toThrow('old_text');
});

test('typed quotes do not change those of the document', () => {
	expect(marked('The supplier’s “new” goods', `The supplier's "old" goods`, 'similar')).toBe('The supplier’s “[new|old]” goods');
	expect(marked('The Supplier pays', 'the supplier waits', 'any-case')).toBe('The Supplier [pays|waits]');
});

test('an empty form field changes as a whole', () => {
	const fields = maskFields('Your name | Your place', ['Your name', 'Your place', 'Gone']);
	const all = changes(fields.text, fields.mask('Your name | Berlin'));
	expect(all).toHaveLength(1);
	expect(fields.fieldAt(fields.text[all[0]!.start])).toMatchObject({field: 1, sample: 'Your place'});
	expect(all[0]!.text).toBe('Berlin');
	expect(fields.unmask(applyChanges(fields.text, all))).toBe('Your name | Berlin');
	const both = changes(fields.text, fields.mask('Ada | Berlin'));
	expect(both.map(({text}) => text)).toEqual(['Ada', 'Berlin']);
});

test('sentences that stand beside the passage are left out of the new text', () => {
	const text = 'One. Two. Three.';
	const shorten = (next: string) => withoutRepeated(next, findText(text, 'Two.'), text);
	expect(shorten('One. Zwei. Three.')).toBe('Zwei.');
	expect(shorten('Zwei.\nThree.')).toBe('Zwei.');
	expect(shorten('Zwei. Drei.')).toBe('Zwei. Drei.');
	expect(shorten('One. Three.')).toBe('One. Three.');
});
