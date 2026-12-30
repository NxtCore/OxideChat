import {expect, test} from 'bun:test';
import type {ImageRun} from '~/types/images';
import {withNewestRuns} from './imageRuns';

const runs = (ids: string, status: ImageRun['status'] = 'done') => [...ids].map(id => ({id, status}) as ImageRun);
const idsOf = (list: ImageRun[]) => list.map(run => run.id).join('');

function refreshed(asked: string, held: string, page: string, has_more: boolean, hasMore = true) {
	const history = withNewestRuns({runs: runs(held, 'running'), hasMore}, new Set(asked), {items: runs(page), has_more}, true);
	return [idsOf(history.runs), history.hasMore];
}

test('the newest page replaces what is held and older runs stay', () => {
	expect(refreshed('dcba', 'dcba', 'dc', true, false)).toEqual(['dcba', false]);
	const {runs: merged} = withNewestRuns({runs: runs('dcba', 'running'), hasMore: false}, new Set('dcba'), {items: runs('dc'), has_more: true}, true);
	expect(merged.map(run => run.status)).toEqual(['done', 'done', 'running', 'running']);
});

test('runs made or deleted elsewhere appear and go', () => {
	expect(refreshed('cba', 'cba', 'dc', true)).toEqual(['dcba', true]);
	expect(refreshed('dcba', 'dcba', 'db', true)).toEqual(['dba', true]);
	expect(refreshed('cba', 'cba', 'ca', false)).toEqual(['ca', false]);
	expect(refreshed('a', 'a', '', false)).toEqual(['', false]);
});

test('a page of new runs only drops the older ones, which would leave a gap', () => {
	expect(refreshed('ba', 'ba', 'fe', true, false)).toEqual(['fe', true]);
});

test('what was started or deleted here during the request stays so', () => {
	expect(refreshed('ba', 'cba', 'ba', false)).toEqual(['cba', false]);
	expect(refreshed('', 'a', '', false)).toEqual(['a', false]);
	expect(refreshed('cba', 'ca', 'cba', false)).toEqual(['ca', false]);
});

test('returning to history drops a deleted tail even when the server still has more', () => {
	const history = withNewestRuns({runs: runs('dcba'), hasMore: true}, new Set('dcba'), {items: runs('dcb'), has_more: true}, false);
	expect(idsOf(history.runs)).toBe('dcb');
	expect(history.hasMore).toBe(true);
});
