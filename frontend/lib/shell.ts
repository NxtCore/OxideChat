// The installed app holds only the connect screen (`shell.tsx`). Every server ships the interface that
// matches it as a signed package in `/app/`, and NSH runs the package it finds in `updates/` at its next
// start. All interfaces carry the same build number, so NSH also accepts an older one: a server that is
// rolled back brings its old interface back.
import {effect, host, lifecycle, nativeModule, platform, signal} from 'nsh';
import {Application} from 'nsh/desktop';
import {shellInfo} from 'nsh/updater';
import {serverAddress} from './server-address';
import {
	CommitQueue,
	FollowState,
	Generation,
	isConnection,
	isFailure,
	isInterface,
	type Connection,
	type Failure,
	type FollowOffer,
	type Interface,
	type Updates,
	type Verification,
} from './shell-core';

export type {Connection, Failure, Interface, Updates, Verification} from './shell-core';

export class ShellError extends Error {
	constructor(readonly reason: Failure) {
		super(reason);
	}
}

const CHECK_EVERY_MS = 10 * 60_000;
export const reopenRequired = signal(false);
const generation = new Generation();
const commits = new CommitQueue();
let mock: Updates | null = null;

export function setUpdatesMock(updates: Updates | null): void {
	mock = updates;
}

const developmentUpdates: Updates = {
	connection: () => 'null',
	check: async () => JSON.stringify({error: 'unsupported'}),
	install: async () => 'stale',
	disconnect: () => 'ok',
	verify: () => 'empty',
};

function updates(): Updates {
	if (mock) return mock;
	try {
		return nativeModule<{Updates: Updates}>('oxide-host').Updates;
	} catch (error) {
		if (shellInfo().packages || !(error instanceof ReferenceError)) throw error;
		return developmentUpdates;
	}
}

function parse(value: string): unknown {
	try {
		return JSON.parse(value);
	} catch {
		throw new ShellError('unsupported');
	}
}

export function connection(): Connection | null {
	const saved = parse(updates().connection());
	if (saved === null) return null;
	if (!isConnection(saved)) throw new ShellError('unsupported');
	return saved;
}

async function latest(server: string): Promise<Interface> {
	const found = parse(await updates().check(server));
	if (typeof found === 'object' && found !== null && 'error' in found) {
		const reason = (found as {error?: unknown}).error;
		if (isFailure(reason)) throw new ShellError(reason);
		throw new ShellError('unsupported');
	}
	if (!isInterface(found)) throw new ShellError('unsupported');
	return found;
}

const beforeLeaving = new Set<() => boolean>();

/** Runs `save` before this interface ends: at a restart, and while it still belongs to its server. */
export function onLeave(save: () => boolean): void {
	beforeLeaving.add(save);
}

function leave() {
	for (const save of beforeLeaving) if (!save()) throw new ShellError('failed');
}

export async function reload(): Promise<void> {
	leave();
	await restart();
}

async function restart() {
	if (platform.desktop) {
		Application.restart();
		return;
	}
	if (platform.os === 'ios') {
		pauseUpdates();
		reopenRequired.set(true);
		return;
	}
	await host.call('shell.run');
}

async function run(server: string, {sha256}: Interface, stale: () => boolean): Promise<'ok' | 'stale' | 'superseded'> {
	try {
		if (stale()) return 'stale';
		const result = await updates().install(server, sha256);
		if (result === 'stale') return 'stale';
		if (result !== 'ok') {
			if (isFailure(result)) throw new ShellError(result);
			throw new ShellError('unsupported');
		}
		return await commits.add(async () => {
			if (stale()) return 'superseded';
			await reload();
			return 'ok';
		});
	} catch (error) {
		if (stale()) return 'stale';
		throw error;
	}
}

export async function connect(address: string): Promise<void> {
	generation.bump();
	const attempt = generation.current();
	const stale = () => generation.stale(attempt);
	const server = serverAddress(address);
	if (!server) throw new ShellError('invalid');
	try {
		const found = await latest(server);
		if (!stale()) await run(server, found, stale);
	} catch (error) {
		if (!stale()) throw error;
	}
}

export function queueLogout<T>(logout: () => Promise<T>): Promise<T> {
	return commits.add(logout);
}

let pauseChecks: (() => () => void) | undefined;

export function pauseUpdates() {
	const resume = pauseChecks?.();
	generation.bump();
	return resume;
}

export async function disconnect(): Promise<void> {
	generation.bump();
	await commits.add(async () => {
		leave();
		const result = updates().disconnect();
		if (result === 'failed') throw new ShellError('failed');
		if (result !== 'ok') throw new ShellError('unsupported');
		await restart();
	});
}

export function verifyActive(): Verification {
	const result = updates().verify();
	if (result === 'ok' || result === 'failed' || result === 'empty' || result === 'restored') return result;
	throw new ShellError('unsupported');
}

export async function prepareInterface(): Promise<boolean> {
	const status = verifyActive();
	if (!shellInfo().packages) return true;
	if (status === 'restored') {
		await reload();
		return false;
	}
	if (status === 'ok' && connection()?.sha256) return true;
	await disconnect();
	return false;
}

/** Follows the server to another version: at once when the app starts, later when the user agrees to `ask`. */
export function followServer(
	connection: Connection,
	ask: (accept: () => void) => void | (() => void),
	onError?: (error: ShellError) => void
) {
	let observer = serverChecks(connection, ask, onError, null);
	pauseChecks = () => {
		observer.clearOffer();
		return () => {
			observer = serverChecks(connection, ask, onError, observer.lastCheck());
		};
	};
	const check = () => observer.check();
	check();
	setInterval(check, CHECK_EVERY_MS);
	effect(() => {
		if (lifecycle() === 'active') check();
	});
}

function serverChecks(
	{server, sha256, failed}: Connection,
	ask: (accept: () => void) => void | (() => void),
	onError: ((error: ShellError) => void) | undefined,
	checked: number | null
) {
	const myGeneration = generation.current();
	const state = new FollowState(sha256);
	let checking = false;
	let latestSeen: Interface | undefined;
	let dismiss: (() => void) | undefined;
	const stale = () => generation.stale(myGeneration);
	const clearOffer = () => {
		const current = dismiss;
		dismiss = undefined;
		current?.();
	};
	const acceptOffer = (found: Interface, offer: FollowOffer) => {
		if (stale() || !state.accept(offer)) return;
		clearOffer();
		const offerStale = () => stale() || !state.valid(offer);
		run(server, found, offerStale)
			.then(result => {
				if (result === 'superseded' && !stale()) {
					state.complete(offer);
					if (latestSeen?.sha256 === sha256) {
						const restore = state.offer(sha256);
						if (restore) acceptOffer(latestSeen, restore);
					}
				} else if (result === 'ok') state.complete(offer);
				else if (!offerStale()) state.fail(offer);
			})
			.catch(error => {
				if (offerStale()) return;
				state.fail(offer);
				if (error instanceof ShellError) onError?.(error);
				else console.warn('The new interface did not load:', error);
			});
	};
	const check = () => {
		if (stale() || checking) return;
		const lastChecked = checked;
		const starting = lastChecked === null;
		if (lastChecked !== null && Date.now() - lastChecked < CHECK_EVERY_MS) return;
		checked = Date.now();
		checking = true;
		latest(server)
			.then(found => {
				if (stale()) return;
				latestSeen = found;
				if (found.sha256 === state.current) {
					state.offer(found.sha256);
					clearOffer();
					return;
				}
				const offer = state.offer(found.sha256);
				if (!offer) return;
				clearOffer();
				const accept = () => acceptOffer(found, offer);
				if (starting && found.sha256 !== failed) return void accept();
				const nextDismiss = ask(accept);
				if (offer.accepted) {
					if (typeof nextDismiss === 'function') nextDismiss();
				} else if (typeof nextDismiss === 'function') dismiss = nextDismiss;
			})
			.catch(error => {
				if (stale()) return;
				if (error instanceof ShellError) onError?.(error);
				else console.warn('No check for a new interface:', error);
			})
			.finally(() => {
				checking = false;
			});
	};
	return {check, clearOffer, lastCheck: () => checked};
}
