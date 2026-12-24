import {describe, expect, test} from 'bun:test';
import {splitHighlightSegments} from './searchHighlight';

describe('splitHighlightSegments', () => {
	test('returns an empty list for empty input', () => {
		expect(splitHighlightSegments('')).toEqual([]);
	});

	test('returns one plain segment when there are no markers', () => {
		expect(splitHighlightSegments('hello world')).toEqual([{text: 'hello world', highlighted: false}]);
	});

	test('splits marked words into highlighted segments', () => {
		expect(splitHighlightSegments('foo \u0002bar\u0003 baz')).toEqual([
			{text: 'foo ', highlighted: false},
			{text: 'bar', highlighted: true},
			{text: ' baz', highlighted: false},
		]);
	});

	test('handles several marked words', () => {
		expect(splitHighlightSegments('\u0002a\u0003 \u0002b\u0003')).toEqual([
			{text: 'a', highlighted: true},
			{text: ' ', highlighted: false},
			{text: 'b', highlighted: true},
		]);
	});

	test('never outputs the marker characters', () => {
		const segments = splitHighlightSegments('\u0002x\u0003y\u0002z');
		expect(segments.map(s => s.text).join('')).toBe('xyz');
	});

	test('tolerates an unclosed start marker', () => {
		expect(splitHighlightSegments('ab \u0002cd')).toEqual([
			{text: 'ab ', highlighted: false},
			{text: 'cd', highlighted: true},
		]);
	});

	test('tolerates a stray end marker', () => {
		expect(splitHighlightSegments('ab\u0003cd')).toEqual([{text: 'abcd', highlighted: false}]);
	});

	test('tolerates nested markers', () => {
		expect(splitHighlightSegments('\u0002a\u0002b\u0003c\u0003d')).toEqual([
			{text: 'abc', highlighted: true},
			{text: 'd', highlighted: false},
		]);
	});

	test('tolerates adjacent markers with no text between them', () => {
		expect(splitHighlightSegments('\u0002\u0003\u0002\u0003')).toEqual([]);
	});
});
