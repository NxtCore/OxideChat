// The installed app holds only the connect screen (`shell.tsx`). Every server ships the interface that
// matches it as a signed package in `/app/`, and NSH runs the package it finds in `updates/` at its next
// start. All interfaces carry the same build number, so NSH also accepts an older one: a server that is
// rolled back brings its old interface back.
import {effect, host, lifecycle, platform, Storage} from 'nsh';
import {Application} from 'nsh/desktop';
import {shellInfo} from 'nsh/updater';
import {createHash} from 'crypto';
import {mkdir, rename, unlink, writeFile} from 'fs/promises';
import {newerThan, serverAddress} from './server-address';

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
const CHECK_EVERY_MS = 10 * 60_000;

export async function connection(): Promise<Connection | null> {
	const saved = await Storage.getItem(KEY);
	return saved ? JSON.parse(saved) : null;
}

async function get(url: string) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
	try {
		return await fetch(url, {signal: controller.signal, cache: 'no-store'});
	} catch {
		throw new ShellError('unreachable');
	} finally {
		clearTimeout(timer);
	}
}

async function latest(server: string): Promise<Interface> {
	const response = await get(`${server}/app/interface.json`);
	if (response.status >= 500) throw new ShellError('unreachable');
	const found = response.ok ? await response.json().catch(() => null) : null;
	if (!found?.sha256 || !found.runtime) throw new ShellError('unsupported');
	if (newerThan(found.runtime, shellInfo().nshVersion)) throw new ShellError('outdated');
	return found;
}

/** Restarts the app into `code`, or into the connect screen. */
async function restartInto(code?: Uint8Array) {
	if (!platform.desktop) return void (await host.call('shell.run', code ? Buffer.from(code).toString('base64') : null));
	const updates = `${process.dataDir}/updates`;
	await mkdir(updates, {recursive: true});
	if (code) await writeFile(`${updates}/next.part`, code);
	for (const name of ['next', 'trying', 'current']) {
		await unlink(`${updates}/${name}.nshpkg`).catch(error => {
			if (error.code !== 'ENOENT') throw error;
		});
	}
	if (code) await rename(`${updates}/next.part`, `${updates}/next.nshpkg`);
	Application.restart();
}

async function run(server: string, {sha256}: Interface) {
	const response = await get(`${server}/app/interface.nshpkg`);
	if (!response.ok) throw new ShellError('unreachable');
	const code = new Uint8Array(
		await response.arrayBuffer().catch(() => {
			throw new ShellError('unreachable');
		})
	);
	if (createHash('sha256').update(code).digest('hex') !== sha256) throw new ShellError('damaged');
	const servers = [server, ...((await connection())?.servers ?? []).filter(other => other !== server)];
	await Storage.setItem(KEY, JSON.stringify({server, sha256, servers}));
	await restartInto(code);
}

export async function connect(address: string) {
	const server = serverAddress(address);
	if (!server) throw new ShellError('invalid');
	await run(server, await latest(server));
}

/** Back to the connect screen. The empty hash tells it that the user asked for it, not an interface that failed. */
export async function disconnect() {
	const saved = await connection();
	if (saved) await Storage.setItem(KEY, JSON.stringify({...saved, sha256: ''}));
	await restartInto();
}

/** Follows the server to another version: at once when the app starts, later when the user agrees to `ask`. */
export function followServer({server, sha256}: Connection, ask: (accept: () => void) => void) {
	let checked = 0;
	let known = sha256;
	const accept = () =>
		latest(server)
			.then(found => run(server, found))
			.catch(error => console.warn('The new interface did not load:', error));
	const check = () => {
		const starting = !checked;
		if (Date.now() - checked < CHECK_EVERY_MS) return;
		checked = Date.now();
		latest(server)
			.then(found => {
				if (found.sha256 === known) return;
				if (starting) return void accept();
				known = found.sha256;
				ask(accept);
			})
			.catch(error => console.warn('No check for a new interface:', error));
	};
	check();
	// Phones pause timers in the background, and a Linux window does not report that it is in use again.
	setInterval(check, CHECK_EVERY_MS);
	effect(() => {
		if (lifecycle() === 'active') check();
	});
}
