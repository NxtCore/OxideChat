import {describe, expect, test} from 'bun:test';
import {formatDuration, groupTurn, knowledgeSources, thoughtExcerpt, toolLabel, toolState, toolTarget} from './chatActivity';

const roleOf = (part: string) => (part.startsWith('step') ? 'step' : part.startsWith('text') ? 'text' : 'content');

describe('groupTurn', () => {
	test('folds text between steps and keeps the answer outside', () => {
		expect(groupTurn(['step1', 'text1', 'step2', 'text2'], roleOf)).toEqual([{steps: ['step1', 'text1', 'step2']}, {part: 'text2'}]);
	});
	test('never folds an image or the text before it', () => {
		expect(groupTurn(['step1', 'text1', 'image', 'step2', 'text2'], roleOf)).toEqual([{steps: ['step1']}, {part: 'text1'}, {part: 'image'}, {steps: ['step2']}, {part: 'text2'}]);
	});
	test('leaves an answer without steps alone', () => {
		expect(groupTurn(['text1'], roleOf)).toEqual([{part: 'text1'}]);
		expect(groupTurn([], roleOf)).toEqual([]);
	});
});

test('describes a tool call in one line', () => {
	expect(toolLabel('github__search-issues')).toBe('Search issues');
	expect(toolTarget('{"limit":5,"query":"spend  by team"}')).toBe('spend by team');
	expect(toolTarget('{"limit":5}')).toBe('');
	expect(toolTarget('{"unfinished')).toBe('');
	expect(thoughtExcerpt('**Checking usage.** Then the rest.')).toBe('Checking usage.');
});

test('tells a running call from one that never finished', () => {
	expect(toolState({output: null, error: null}, true)).toBe('running');
	expect(toolState({output: null, error: null}, false)).toBe('stopped');
	expect(toolState({output: '{}', error: 'refused'}, false)).toBe('failed');
});

test('formats durations', () => {
	expect(formatDuration(20)).toBe('0.1s');
	expect(formatDuration(59_700)).toBe('1m 00s');
	expect(formatDuration(65_000)).toBe('1m 05s');
});

test('drops source links that are not http', () => {
	const output = JSON.stringify({sources: [{title: 'A', url: 'javascript:alert(1)'}, null, {knowledge_base: 'KB', url: 'https://a.test'}]});
	expect(knowledgeSources({tool_name: 'knowledge_search', output}).map(source => [source.title, source.url])).toEqual([['A', null], ['KB', 'https://a.test']]);
});
