import {describe, expect, test} from 'bun:test';
import {formatDuration, groupTurn, knowledgeSources, thoughtExcerpt, toolImage, toolLabel, toolState, toolTarget} from './chatActivity';

const roleOf = (part: string) =>
	part.startsWith('step') ? 'step' : part.startsWith('agent') ? 'agent' : part.startsWith('result') ? 'result' : part.startsWith('text') ? 'text' : 'content';

describe('groupTurn', () => {
	test('folds text between steps and keeps the answer outside', () => {
		expect(groupTurn(['step1', 'text1', 'step2', 'text2'], roleOf, true)).toEqual([{steps: ['step1', 'text1', 'step2']}, {part: 'text2'}]);
	});
	test('keeps text before the first step outside', () => {
		expect(groupTurn(['text1', 'step1', 'text2', 'step2', 'text3'], roleOf, true)).toEqual([{part: 'text1'}, {steps: ['step1', 'text2', 'step2']}, {part: 'text3'}]);
	});
	test('never folds an image or the text before it', () => {
		expect(groupTurn(['step1', 'text1', 'image', 'step2', 'text2'], roleOf, true)).toEqual([{steps: ['step1']}, {part: 'text1'}, {part: 'image'}, {steps: ['step2']}, {part: 'text2'}]);
	});
	test('keeps what was written while a subagent still worked', () => {
		expect(groupTurn(['step1', 'text1', 'result1', 'text2'], roleOf, true)).toEqual([{steps: ['step1']}, {part: 'text1'}, {steps: ['result1']}, {part: 'text2'}]);
		expect(groupTurn(['step1', 'result1', 'text1'], roleOf, true)).toEqual([{steps: ['step1', 'result1']}, {part: 'text1'}]);
	});
	test('keeps the last text of a turn that broke off', () => {
		const parts = ['step1', 'text1', 'step2', 'text2', 'step3'];
		expect(groupTurn(parts, roleOf, true)).toEqual([{steps: ['step1', 'text1', 'step2']}, {part: 'text2'}, {steps: ['step3']}]);
		expect(groupTurn(parts, roleOf, false)).toEqual([{steps: parts}]);
	});
	test('leaves an answer without steps alone', () => {
		expect(groupTurn(['text1'], roleOf, true)).toEqual([{part: 'text1'}]);
		expect(groupTurn([], roleOf, true)).toEqual([]);
	});
	test('keeps the last text when a turn ends on an agent or result', () => {
		expect(groupTurn(['step1', 'text1', 'agent1', 'result1'], roleOf, true)).toEqual([{steps: ['step1']}, {part: 'text1'}, {steps: ['agent1', 'result1']}]);
		expect(groupTurn(['step1', 'text1', 'agent1'], roleOf, true)).toEqual([{steps: ['step1']}, {part: 'text1'}, {steps: ['agent1']}]);
	});
	test('keeps text written while a subagent is open visible', () => {
		expect(groupTurn(['agent1', 'text1', 'step1', 'text2', 'result1', 'text3'], roleOf, true)).toEqual([
			{steps: ['agent1']},
			{part: 'text1'},
			{steps: ['step1']},
			{part: 'text2'},
			{steps: ['result1']},
			{part: 'text3'},
		]);
	});
	test('keeps text visible while any subagent is still open', () => {
		expect(groupTurn(['agent1', 'agent2', 'result1', 'text1', 'step1', 'text2'], roleOf, true)).toEqual([{steps: ['agent1', 'agent2', 'result1']}, {part: 'text1'}, {steps: ['step1']}, {part: 'text2'}]);
	});
	test('folds text between steps again once all results are in', () => {
		expect(groupTurn(['agent1', 'result1', 'text1', 'step1', 'text2'], roleOf, true)).toEqual([{steps: ['agent1', 'result1', 'text1', 'step1']}, {part: 'text2'}]);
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
	expect(toolState({output: null, error: null, execution_ms: null}, true)).toBe('running');
	expect(toolState({output: null, error: null, execution_ms: null}, false)).toBe('stopped');
	expect(toolState({output: '', error: null, execution_ms: 12}, false)).toBe('done');
	expect(toolState({output: '{}', error: 'refused', execution_ms: 12}, false)).toBe('failed');
});

test('shows only images a tool really answered with', () => {
	expect(toolImage('{"image_id":"78a12a14-b132-4687-b9b7-52c8a8070b20"}')).toBe('/api/v1/files/78a12a14-b132-4687-b9b7-52c8a8070b20');
	expect(toolImage({url: 'https://a.test/cat.PNG?size=2'})).toBe('https://a.test/cat.PNG?size=2');
	expect(toolImage({url: 'https://a.test/page'})).toBeNull();
	expect(toolImage({image_url: 'javascript:alert(1)'})).toBeNull();
	expect(toolImage('plain text')).toBeNull();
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
