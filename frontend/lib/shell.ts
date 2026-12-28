// The installed app holds only the connect screen (`shell.tsx`). Every server ships the interface that
// matches it as a signed package in `/app/`, and NSH runs the package it finds in `updates/` at its next
// start. All interfaces carry the same build number, so NSH also accepts an older one: a server that is
// rolled back brings its old interface back.
import {effect, host, lifecycle, platform, Storage} from 'nsh';
import {Application} from 'nsh/desktop';
import {shellInfo} from 'nsh/updater';
import {createHash} from 'crypto';
import {mkdir, readFile, rename, unlink, writeFile} from 'fs/promises';
import {newerThan, serverAddress} from './server-address';
import {exceedsSize, FollowState, Generation, isInterface, stageOperations} from './shell-core';

interface Interface {
	version: string;
	runtime: string;
	sha256: string;
}
interface Connection {
	server: string;
	sha256: string;
	servers: string[];
}
export type Failure = 'invalid' | 'unreachable' | 'unsupported' | 'outdated' | 'damaged';

export class ShellError extends Error {
	constructor(readonly reason: Failure) {
		super(reason);
	}
}

const KEY = 'shell';
const TIMEOUT_MS = 10_000;
const BODY_TIMEOUT_MS = 30_000;
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_PACKAGE_BYTES = 50 * 1024 * 1024;
const CHECK_EVERY_MS = 10 * 60_000;

const generation = new Generation();

export async function connection(): Promise<Connection | null> {
	const saved = await Storage.getItem(KEY);
	return saved ? JSON.parse(saved) : null;
}

async function fetchBounded(url: string, server: string, max: number, timeoutMs: number): Promise<Uint8Array> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetch(url, {
			signal: controller.signal,
			cache: 'no-store',
			redirect: 'error',
			credentials: 'omit',
		});
		if (response.url && new URL(response.url).origin !== server) throw new ShellError('unreachable');
		if (!response.ok) throw new ShellError('unreachable');
		const announced = Number(response.headers.get('content-length'));
		if (exceedsSize(announced, max)) throw new ShellError('damaged');
		const reader = response.body?.getReader();
		if (!reader) throw new ShellError('unreachable');
		const chunks: Uint8Array[] = [];
		let total = 0;
		while (true) {
			const {done, value} = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > max) {
				await reader.cancel();
				throw new ShellError('damaged');
			}
			chunks.push(value);
		}
		const result = new Uint8Array(total);
		let offset = 0;
		for (const chunk of chunks) {
			result.set(chunk, offset);
			offset += chunk.byteLength;
		}
		return result;
	} catch (error) {
		if (error instanceof ShellError) throw error;
		throw new ShellError('unreachable');
	} finally {
		clearTimeout(timer);
	}
}

async function latest(server: string): Promise<Interface> {
	const body = await fetchBounded(`${server}/app/interface.json`, server, MAX_MANIFEST_BYTES, TIMEOUT_MS);
	let found: unknown;
	try {
		found = JSON.parse(new TextDecoder().decode(body));
	} catch {
		throw new ShellError('unsupported');
	}
	if (!isInterface(found)) throw new ShellError('unsupported');
	if (newerThan(found.runtime, shellInfo().nshVersion)) throw new ShellError('outdated');
	return found;
}

async function download(server: string, sha256: string): Promise<Uint8Array> {
	const code = await fetchBounded(`${server}/app/interface.nshpkg`, server, MAX_PACKAGE_BYTES, BODY_TIMEOUT_MS);
	if (createHash('sha256').update(code).digest('hex') !== sha256) throw new ShellError('damaged');
	return code;
}

async function stage(code?: Uint8Array) {
	const updates = `${process.dataDir}/updates`;
	await mkdir(updates, {recursive: true});
	for (const op of stageOperations(updates, code)) {
		if (op.kind === 'write') await writeFile(op.path, op.data!);
		else if (op.kind === 'rename') await rename(op.path, op.to!);
		else
			await unlink(op.path).catch(error => {
				if (error.code !== 'ENOENT') throw error;
			});
	}
}

async function run(server: string, {sha256}: Interface, stale?: () => boolean) {
	const myGeneration = generation.current();
	const code = await download(server, sha256);
	if (stale?.() || generation.stale(myGeneration)) return;
	if (platform.desktop) {
		await stage(code);
		if (stale?.() || generation.stale(myGeneration)) return;
		const servers = [server, ...((await connection())?.servers ?? []).filter(other => other !== server)];
		await Storage.setItem(KEY, JSON.stringify({server, sha256, servers}));
		Application.restart();
	} else {
		const previous = await connection();
		const servers = [server, ...(previous?.servers ?? []).filter(other => other !== server)];
		await Storage.setItem(KEY, JSON.stringify({server, sha256, servers}));
		try {
			await host.call('shell.run', Buffer.from(code).toString('base64'));
		} catch (error) {
			if (!generation.stale(myGeneration)) {
				if (previous) await Storage.setItem(KEY, JSON.stringify(previous));
				else await Storage.removeItem(KEY);
			}
			throw error;
		}
	}
}

export async function connect(address: string) {
	generation.bump();
	const attempt = generation.current();
	const server = serverAddress(address);
	if (!server) throw new ShellError('invalid');
	const found = await latest(server);
	if (!generation.stale(attempt)) await run(server, found);
}

/** Back to the connect screen. The empty hash tells it that the user asked for it, not an interface that failed. */
export async function disconnect() {
	generation.bump();
	if (platform.desktop) {
		await stage();
		const saved = await connection();
		if (saved) await Storage.setItem(KEY, JSON.stringify({...saved, sha256: ''}));
		Application.restart();
	} else {
		const saved = await connection();
		if (saved) await Storage.setItem(KEY, JSON.stringify({...saved, sha256: ''}));
		await host.call('shell.run', null);
	}
}

export async function verifyActive(): Promise<void> {
	if (!platform.desktop) return;
	const saved = await connection();
	if (!saved?.sha256) return;
	const updates = `${process.dataDir}/updates`;
	for (const name of ['trying.nshpkg', 'current.nshpkg']) {
		try {
			const data = await readFile(`${updates}/${name}`);
			if (createHash('sha256').update(data).digest('hex') === saved.sha256) return;
		} catch {}
	}
	await Storage.setItem(KEY, JSON.stringify({...saved, sha256: ''}));
}

/** Follows the server to another version: at once when the app starts, later when the user agrees to `ask`. */
export function followServer({server, sha256}: Connection, ask: (accept: () => void) => void, onError?: (error: ShellError) => void) {
	const myGeneration = generation.current();
	const state = new FollowState(sha256);
	let checked = 0;
	const stale = () => generation.stale(myGeneration);
	const accept = () => {
		if (stale()) return;
		latest(server)
			.then(found => {
				if (stale()) return;
				return run(server, found, stale);
			})
			.catch(error => {
				if (stale()) return;
				state.fail();
				if (error instanceof ShellError) onError?.(error);
				else console.warn('The new interface did not load:', error);
			});
	};
	const check = () => {
		if (stale()) return;
		const starting = !checked;
		if (Date.now() - checked < CHECK_EVERY_MS) return;
		checked = Date.now();
		latest(server)
			.then(found => {
				if (stale()) return;
				if (!state.offer(found.sha256)) return;
				if (starting) return void accept();
				ask(accept);
			})
			.catch(error => {
				if (stale()) return;
				if (error instanceof ShellError) onError?.(error);
				else console.warn('No check for a new interface:', error);
			});
	};
	check();
	// Phones pause timers in the background, and a Linux window does not report that it is in use again.
	setInterval(check, CHECK_EVERY_MS);
	effect(() => {
		if (lifecycle() === 'active') check();
	});
}
