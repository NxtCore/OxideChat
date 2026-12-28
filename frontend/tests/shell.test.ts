import {expect, test} from 'nsh/test';
import {FollowState, Generation, isConnection, isFailure, isInterface} from '../lib/shell-core';
import {activeConnection, activeHash} from './shell-mock';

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
	expect(state.offer('aaa')).toBeNull();
	const offer = state.offer('bbb')!;
	expect(offer.sha256).toBe('bbb');
	expect(state.current).toBe('aaa');
	expect(state.offer('bbb')).toBeNull();
	expect(state.accept(offer)).toBe(true);
	expect(state.accept(offer)).toBe(false);
	state.fail(offer);
	expect(state.current).toBe('aaa');
	expect(state.valid(offer)).toBe(false);
	expect(state.offer('bbb')).not.toBeNull();
});

test('an A-B-A sequence invalidates the stale B offer without offering the active A', () => {
	const state = new FollowState('aaa');
	const offer = state.offer('bbb')!;
	expect(state.offer('aaa')).toBeNull();
	expect(state.valid(offer)).toBe(false);
	expect(state.accept(offer)).toBe(false);
	expect(state.current).toBe('aaa');
	expect(state.offer('aaa')).toBeNull();
});

test('a stale failure cannot clear a newer offer and completion changes the active hash', () => {
	const state = new FollowState('aaa');
	const stale = state.offer('bbb')!;
	const current = state.offer('ccc')!;
	state.fail(stale);
	expect(state.valid(current)).toBe(true);
	expect(state.accept(current)).toBe(true);
	state.complete(current);
	expect(state.current).toBe('ccc');
	expect(state.valid(current)).toBe(false);
	expect(state.offer('ccc')).toBeNull();
});

test('an accepted package that finishes after a newer offer remains the recorded active package', () => {
	const state = new FollowState('aaa');
	const offer = state.offer('bbb')!;
	expect(state.accept(offer)).toBe(true);
	expect(state.offer('aaa')).toBeNull();
	state.complete(offer);
	expect(state.current).toBe('bbb');
	expect(state.offer('aaa')).not.toBeNull();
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

test('connection schema checks preserve the native record and optional failed hash', () => {
	expect(isConnection(activeConnection)).toBe(true);
	expect(isConnection({...activeConnection, failed: activeHash})).toBe(true);
	expect(isConnection({...activeConnection, sha256: ''})).toBe(true);
	expect(isConnection({...activeConnection, sha256: 'oldhash'})).toBe(false);
	expect(isConnection({...activeConnection, servers: 'none'})).toBe(false);
	expect(isConnection({...activeConnection, failed: 'bad'})).toBe(false);
	expect(isConnection(null)).toBe(false);
});

test('native failure codes are distinguished from malformed host responses', () => {
	for (const code of ['invalid', 'unreachable', 'damaged', 'unsupported', 'outdated', 'failed']) {
		expect(isFailure(code)).toBe(true);
	}
	expect(isFailure('stale')).toBe(false);
	expect(isFailure('unknown')).toBe(false);
	expect(isFailure(null)).toBe(false);
});
