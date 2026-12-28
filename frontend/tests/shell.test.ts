import {expect, test} from 'nsh/test';
import {exceedsSize, FollowState, Generation, isInterface, stageOperations} from '../lib/shell-core';

test('staging a package writes a partial file and renames it, touching no known-good package', () => {
	const code = new Uint8Array([1, 2, 3]);
	const ops = stageOperations('/data/updates', code);
	expect(ops).toEqual([
		{kind: 'write', path: '/data/updates/next.part', data: code},
		{kind: 'rename', path: '/data/updates/next.part', to: '/data/updates/next.nshpkg'},
	]);
	for (const op of ops) {
		expect(op.path).not.toContain('current.nshpkg');
		expect(op.path).not.toContain('trying.nshpkg');
		expect(op.to ?? '').not.toContain('current.nshpkg');
		expect(op.to ?? '').not.toContain('trying.nshpkg');
	}
});

test('an intentional disconnect clears every package so the shell is shown', () => {
	const ops = stageOperations('/data/updates');
	expect(ops).toEqual([
		{kind: 'delete', path: '/data/updates/next.nshpkg'},
		{kind: 'delete', path: '/data/updates/next.part'},
		{kind: 'delete', path: '/data/updates/trying.nshpkg'},
		{kind: 'delete', path: '/data/updates/current.nshpkg'},
	]);
});

test('a size over the bound is refused; a missing or invalid size is not', () => {
	const max = 50 * 1024 * 1024;
	expect(exceedsSize(max + 1, max)).toBe(true);
	expect(exceedsSize(max, max)).toBe(false);
	expect(exceedsSize(0, max)).toBe(false);
	expect(exceedsSize(NaN, max)).toBe(false);
	expect(exceedsSize(Infinity, max)).toBe(true);
});

test('a follow started before a connect or disconnect stands down', () => {
	const generation = new Generation();
	const before = generation.current();
	expect(generation.stale(before)).toBe(false);
	generation.bump();
	expect(generation.stale(before)).toBe(true);
	expect(generation.stale(generation.current())).toBe(false);
	generation.bump();
	expect(generation.stale(before)).toBe(true);
});

test('a failed update is offered again at the next check', () => {
	const state = new FollowState('aaa');
	expect(state.current).toBe('aaa');
	expect(state.offer('aaa')).toBe(false);
	expect(state.offer('bbb')).toBe(true);
	expect(state.current).toBe('bbb');
	expect(state.offer('bbb')).toBe(false);
	state.fail();
	expect(state.current).toBe('aaa');
	expect(state.offer('bbb')).toBe(true);
});

test('a new version replaces the seen one; after a failure the original is current again', () => {
	const state = new FollowState('aaa');
	state.offer('bbb');
	expect(state.offer('ccc')).toBe(true);
	expect(state.current).toBe('ccc');
	state.fail();
	expect(state.current).toBe('aaa');
	expect(state.offer('aaa')).toBe(false);
	expect(state.offer('ccc')).toBe(true);
});

test('manifest schema checks accept only well-formed interfaces', () => {
	const valid = {version: '1.0.0', runtime: '0.11.1', sha256: 'a'.repeat(64)};
	expect(isInterface(valid)).toBe(true);
	for (const change of [{version: ''}, {version: 1}, {runtime: undefined}, {runtime: 'invalid'}, {sha256: 'abc'}, {sha256: undefined}]) {
		expect(isInterface({...valid, ...change})).toBe(false);
	}
	expect(isInterface(null)).toBe(false);
	expect(isInterface('string')).toBe(false);
	expect(isInterface(42)).toBe(false);
});
