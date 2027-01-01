import {expect, test} from 'bun:test';
import {plainText} from './paragraphs';
import {part} from './word';

test('paragraph and line marks of Word become line breaks', () => {
	expect(plainText('One\rTwo\vThree\r')).toBe('One\nTwo\nThree');
	expect(plainText('\r')).toBe('');
});

test('a long selection is read in parts', () => {
	const text = 'a'.repeat(20_000) + 'b'.repeat(5);
	const first = part(text, 0);
	expect(first).toEqual({text: 'a'.repeat(20_000), total_characters: 20_005, next_offset: 20_000});
	expect(part(text, first.next_offset!)).toEqual({text: 'bbbbb', total_characters: 20_005});
});

test('an emoji is never cut in half', () => {
	const text = 'a'.repeat(19_999) + '😀b';
	const first = part(text, 0);
	expect(first.text).toBe('a'.repeat(19_999));
	expect(part(text, first.next_offset!).text).toBe('😀b');
	expect(part(text, 20_000).text).toBe('😀b');
});

test('an offset a model made up still gives a valid part', () => {
	expect(part('abc', -5).text).toBe('abc');
	expect(part('abc', Number.NaN).text).toBe('abc');
	expect(part('abc', 99)).toEqual({text: '', total_characters: 3});
});
