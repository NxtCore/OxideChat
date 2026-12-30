import {expect, test} from 'nsh/test';
import {chatDraftKey} from '../../legacy/utils/chatDraft';
import {createHostStorage, prefixStorage, type NativeScopedStorage} from '../lib/host-storage';

function fakeNative() {
	let snapshot = {version: 1, revision: 'revision-0', values: {} as Record<string, string>};
	const writes: string[] = [];
	let fail = false;
	const native: NativeScopedStorage = {
		read: () => JSON.stringify(snapshot),
		write(serialized: string) {
			if (fail) throw new Error('stale storage snapshot');
			const next = JSON.parse(serialized);
			if (next.revision !== snapshot.revision) throw new Error('stale storage snapshot');
			writes.push(serialized);
			snapshot = {...next, revision: `revision-${writes.length}`};
			return JSON.stringify(snapshot);
		},
	};
	return {
		native,
		writes,
		snapshot: () => snapshot,
		failWrites: (value = true) => (fail = value),
	};
}

test('host storage keeps the synchronous localStorage adapter and draft keys', () => {
	const origin = 'https://one.example';
	const fake = fakeNative();
	const draft = chatDraftKey('user-1', 'chat-1');
	fake.snapshot().values[`${origin}|${draft}`] = 'saved draft';
	const native = createHostStorage(fake.native);
	const storage = prefixStorage(origin, native);

	expect(storage.getItem(draft)).toBe('saved draft');
	storage.setItem(draft, 'updated draft');
	expect(storage.getItem(draft)).toBe('updated draft');
	expect(fake.writes.length).toBe(0);
	native.flush();
	expect(fake.writes.length).toBe(1);
	expect(fake.snapshot().values[`${origin}|${draft}`]).toBe('updated draft');
	storage.setItem('plain', 'value');
	expect(storage.getItem('plain')).toBe('value');
	storage.removeItem(draft);
	expect(storage.getItem(draft)).toBeNull();
	native.flush();
	expect(fake.writes.length).toBe(2);
	expect(fake.snapshot().values).toEqual({[`${origin}|plain`]: 'value'});
	native.flush();
	expect(fake.writes.length).toBe(2);
	expect(storage.keys()).toEqual(['plain']);
});

test('host storage only exposes keys for the selected origin prefix', () => {
	const origin = 'https://one.example';
	const fake = fakeNative();
	fake.snapshot().values = {
		[`${origin}|mine`]: 'one',
		'https://two.example|other': 'two',
		unprefixed: 'three',
	};
	const native = createHostStorage(fake.native);
	const storage = prefixStorage(origin, native);
	expect(storage.keys()).toEqual(['mine']);
	expect(storage.getItem('other')).toBeNull();
	storage.setItem('new', 'value');
	native.flush();
	expect(fake.snapshot().values['https://two.example|other']).toBe('two');
	expect(fake.snapshot().values.unprefixed).toBe('three');
});

test('a burst of changes reaches the disk as one commit', async () => {
	const fake = fakeNative();
	const storage = createHostStorage(fake.native);
	for (const text of ['h', 'he', 'hel', 'hell', 'hello']) storage.setItem('draft', text);
	storage.setItem('draft', 'hello');
	expect(fake.writes.length).toBe(0);
	await new Promise(done => setTimeout(done, 400));
	expect(fake.writes.length).toBe(1);
	expect(fake.snapshot().values).toEqual({draft: 'hello'});
});

test('a rejected write keeps the app running with the values in memory', () => {
	const fake = fakeNative();
	const storage = createHostStorage(fake.native);
	storage.setItem('key', 'before');
	storage.flush();
	fake.failWrites();
	storage.setItem('key', 'after');
	storage.flush();
	expect(storage.getItem('key')).toBe('after');
	expect(fake.snapshot().values).toEqual({key: 'before'});
});

test('removing a missing key does not write a snapshot', () => {
	const fake = fakeNative();
	const storage = createHostStorage(fake.native);
	storage.removeItem('missing');
	storage.flush();
	expect(fake.writes.length).toBe(0);
	expect(storage.keys()).toEqual([]);
});

test('a failed private deletion is retried on the next flush without another edit', () => {
	const fake = fakeNative();
	const draft = chatDraftKey('user', null);
	fake.snapshot().values[draft] = 'private';
	const storage = createHostStorage(fake.native);
	storage.removeItem(draft);
	fake.failWrites();
	expect(storage.flush()).toBe(false);
	fake.failWrites(false);
	expect(storage.flush()).toBe(true);
	expect(createHostStorage(fake.native).getItem(draft)).toBeNull();
});

test('private deletions survive a revision conflict and preserve unrelated newer values', () => {
	const fake = fakeNative();
	const draft = chatDraftKey('user', null);
	fake.snapshot().values[draft] = 'private';
	const first = createHostStorage(fake.native);
	const second = createHostStorage(fake.native);
	second.setItem('appearance', 'dark');
	expect(second.flush()).toBe(true);
	first.removeItem(draft);
	expect(first.flush()).toBe(true);
	expect(fake.snapshot().values).toEqual({appearance: 'dark'});
	expect(first.getItem('appearance')).toBe('dark');
});

test('revision recovery never replays pending edits into a different server', () => {
	const fake = fakeNative();
	const storage = createHostStorage(fake.native, () => false);
	storage.setItem('draft', 'private');
	fake.snapshot().revision = 'different-server';
	expect(storage.flush()).toBe(false);
	expect(fake.snapshot().values).toEqual({});
});

test('session reset purges drafts and workspace added by a concurrent writer even from an empty snapshot', () => {
	const fake = fakeNative();
	const server = 'https://one.example';
	const first = createHostStorage(fake.native);
	const second = createHostStorage(fake.native);
	const storage = prefixStorage(server, second);
	const draft = chatDraftKey('user', null);
	storage.setItem(draft, 'private');
	storage.setItem('oxide-active-workspace', 'private');
	storage.setItem('appearance', 'dark');
	second.setItem('https://two.example|' + draft, 'elsewhere');
	expect(second.flush()).toBe(true);
	expect(first.purgeSession(server)).toBe(true);
	const saved = prefixStorage(server, createHostStorage(fake.native));
	expect(saved.keys()).toEqual(['appearance']);
	expect(saved.getItem('appearance')).toBe('dark');
	expect(fake.snapshot().values['https://two.example|' + draft]).toBe('elsewhere');
});

test('a failed purge retries against newer keys without deleting the next session’s changes', () => {
	const fake = fakeNative();
	const server = 'https://one.example';
	const first = createHostStorage(fake.native);
	fake.failWrites();
	expect(first.purgeSession(server)).toBe(false);
	fake.failWrites(false);
	const second = createHostStorage(fake.native);
	prefixStorage(server, second).setItem(chatDraftKey('previous', null), 'private');
	expect(second.flush()).toBe(true);
	const draft = chatDraftKey('next', null);
	prefixStorage(server, first).setItem(draft, 'new');
	expect(first.flush()).toBe(true);
	const saved = prefixStorage(server, createHostStorage(fake.native));
	expect(saved.keys()).toEqual([draft]);
	expect(saved.getItem(draft)).toBe('new');
});

test('a late writer cannot restore private data after another instance signed out', () => {
	const fake = fakeNative();
	const server = 'https://one.example';
	const first = createHostStorage(fake.native);
	const late = createHostStorage(fake.native);
	const old = prefixStorage(server, late);
	const draft = chatDraftKey('previous', null);
	old.setItem(draft, 'private');
	old.setItem('oxide-active-workspace', 'private');
	old.setItem('appearance', 'dark');
	late.setItem('https://two.example|' + draft, 'elsewhere');
	expect(first.purgeSession(server)).toBe(true);
	expect(late.flush()).toBe(true);
	const saved = createHostStorage(fake.native);
	expect(prefixStorage(server, saved).keys()).toEqual(['appearance']);
	expect(prefixStorage(server, saved).getItem('appearance')).toBe('dark');
	expect(saved.getItem('https://two.example|' + draft)).toBe('elsewhere');
	expect(old.getItem(draft)).toBeNull();
});

test('a stale draft deletion cannot erase a new session’s draft or trigger another write', () => {
	const fake = fakeNative();
	const server = 'https://one.example';
	const draft = chatDraftKey('same-user', null);
	fake.snapshot().values[server + '|' + draft] = 'old';
	const late = createHostStorage(fake.native);
	prefixStorage(server, late).removeItem(draft);
	const current = createHostStorage(fake.native);
	expect(current.purgeSession(server)).toBe(true);
	prefixStorage(server, current).setItem(draft, 'new');
	expect(current.flush()).toBe(true);
	expect(late.flush()).toBe(true);
	expect(fake.writes.length).toBe(2);
	expect(prefixStorage(server, late).getItem(draft)).toBe('new');
});

test('retrying a failed purge preserves edits made after another instance completed the purge', () => {
	const fake = fakeNative();
	const server = 'https://one.example';
	const late = createHostStorage(fake.native);
	fake.failWrites();
	expect(late.purgeSession(server)).toBe(false);
	fake.failWrites(false);
	const current = createHostStorage(fake.native);
	expect(current.purgeSession(server)).toBe(true);
	const draft = chatDraftKey('next', null);
	prefixStorage(server, current).setItem(draft, 'new');
	expect(current.flush()).toBe(true);
	expect(late.flush()).toBe(true);
	expect(prefixStorage(server, createHostStorage(fake.native)).getItem(draft)).toBe('new');
});

test('a late native theme write cannot restore account fields after sign-out', () => {
	const fake = fakeNative();
	const server = 'https://one.example';
	const key = 'oxide-theme-store';
	const mode = {modePreference: 'system', currentMode: 'dark'};
	const privateTheme = {cssVars: {light: {primary: 'red'}}, selectedThemeUrl: 'https://example.com/private'};
	fake.snapshot().values[server + '|' + key] = JSON.stringify({...mode, ...privateTheme});
	const current = createHostStorage(fake.native);
	const late = createHostStorage(fake.native);
	prefixStorage(server, late).setItem(key, JSON.stringify({...mode, ...privateTheme, currentMode: 'light'}));
	expect(current.purgeSession(server)).toBe(true);
	expect(late.flush()).toBe(true);
	const saved = prefixStorage(server, createHostStorage(fake.native));
	expect(JSON.parse(saved.getItem(key)!)).toEqual(mode);
	expect(fake.writes.length).toBe(1);
});

test('a pending theme write leaves a newer account theme intact', () => {
	const fake = fakeNative();
	const server = 'https://one.example';
	const key = 'oxide-theme-store';
	const current = createHostStorage(fake.native);
	const late = createHostStorage(fake.native);
	prefixStorage(server, late).setItem(key, JSON.stringify({selectedThemeUrl: 'old'}));
	expect(current.purgeSession(server)).toBe(true);
	const next = JSON.stringify({modePreference: 'light', selectedThemeUrl: 'new'});
	prefixStorage(server, current).setItem(key, next);
	expect(current.flush()).toBe(true);
	expect(late.flush()).toBe(true);
	expect(prefixStorage(server, late).getItem(key)).toBe(next);
});

test('signing out from a stale window preserves the latest device mode', () => {
	const fake = fakeNative();
	const server = 'https://one.example';
	const key = 'oxide-theme-store';
	const stale = createHostStorage(fake.native);
	const current = createHostStorage(fake.native);
	const mode = {modePreference: 'dark', currentMode: 'dark'};
	prefixStorage(server, current).setItem(key, JSON.stringify({...mode, selectedThemeUrl: 'private'}));
	expect(current.flush()).toBe(true);
	prefixStorage(server, stale).setItem(key, JSON.stringify({modePreference: 'light', currentMode: 'light'}));
	expect(stale.purgeSession(server)).toBe(true);
	const saved = prefixStorage(server, createHostStorage(fake.native));
	expect(JSON.parse(saved.getItem(key)!)).toEqual(mode);
});

test('an unrelated write during logout keeps the only device mode available', () => {
	const fake = fakeNative();
	const server = 'https://one.example';
	const key = 'oxide-theme-store';
	const first = createHostStorage(fake.native);
	const other = createHostStorage(fake.native);
	const mode = {modePreference: 'dark', currentMode: 'dark'};
	prefixStorage(server, first).setItem(key, JSON.stringify({...mode, selectedThemeUrl: 'private'}));
	other.setItem('appearance', 'compact');
	expect(other.flush()).toBe(true);
	expect(first.purgeSession(server)).toBe(true);
	expect(JSON.parse(prefixStorage(server, first).getItem(key)!)).toEqual(mode);
});
