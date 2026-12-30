import {describe, expect, test} from 'bun:test';
import {formatDuration, groupTurn, isSoleThought, knowledgeSources, parseJson, thoughtExcerpt, toolLabel, toolState, toolTarget} from './chatActivityShared';

const roleOf = (part: string) =>
	part.startsWith('step') ? 'step' : part.startsWith('agent') ? 'agent' : part.startsWith('result') ? 'result' : part.startsWith('text') ? 'text' : 'content';

describe('chatActivityShared', () => {
	test('groupTurn folds text between steps and keeps the answer outside', () => {
		expect(groupTurn(['step1', 'text1', 'step2', 'text2'], roleOf, true)).toEqual([{steps: ['step1', 'text1', 'step2']}, {part: 'text2'}]);
	});

	test('parseJson parses strings and passes through non-strings', () => {
		expect(parseJson('{"a":1}')).toEqual({a: 1});
		expect(parseJson('not json')).toBeNull();
		expect(parseJson(42)).toBe(42);
		expect(parseJson(null)).toBeNull();
	});

	test('toolLabel humanizes tool names', () => {
		expect(toolLabel('knowledge_search')).toBe('Knowledge search');
		expect(toolLabel('prefix__my-tool')).toBe('My tool');
	});

	test('toolTarget picks the most telling argument', () => {
		expect(toolTarget('{"query":"hello world"}')).toBe('hello world');
		expect(toolTarget('{"path":"/tmp/file.txt"}')).toBe('/tmp/file.txt');
		expect(toolTarget('not json')).toBe('');
	});

	test('thoughtExcerpt trims markdown and cuts at the first sentence', () => {
		expect(thoughtExcerpt('**Hello** there world. This is more.')).toBe('Hello there world.');
		expect(thoughtExcerpt('short')).toBe('short');
	});

	test('toolState distinguishes running, done, failed, stopped', () => {
		expect(toolState({output: null, error: null, execution_ms: null}, true)).toBe('running');
		expect(toolState({output: null, error: null, execution_ms: null}, false)).toBe('stopped');
		expect(toolState({output: 'ok', error: null, execution_ms: null}, false)).toBe('done');
		expect(toolState({output: null, error: 'boom', execution_ms: null}, false)).toBe('failed');
	});

	test('formatDuration formats sub-second and longer durations', () => {
		expect(formatDuration(500)).toBe('0.5s');
		expect(formatDuration(5000)).toBe('5s');
		expect(formatDuration(65000)).toBe('1m 05s');
	});

	test('knowledgeSources extracts sources from knowledge_search output', () => {
		const tool = {tool_name: 'knowledge_search', output: '{"sources":[{"title":"Doc","url":"https://example.com","text":"body"}]}'};
		const sources = knowledgeSources(tool);
		expect(sources).toHaveLength(1);
		expect(sources[0]!.title).toBe('Doc');
		expect(sources[0]!.url).toBe('https://example.com');
		expect(knowledgeSources({tool_name: 'other', output: '{}'})).toEqual([]);
	});

	test('isSoleThought detects a single thought step', () => {
		expect(isSoleThought([{kind: 'thought'}])).toBe(true);
		expect(isSoleThought([{kind: 'tool'}])).toBe(false);
		expect(isSoleThought([{kind: 'thought'}, {kind: 'tool'}])).toBe(false);
		expect(isSoleThought([])).toBe(false);
	});
});
