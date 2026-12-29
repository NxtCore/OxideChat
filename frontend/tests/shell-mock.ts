import type {Connection, Failure, Interface, Updates, Verification} from '../lib/shell';

export const server = 'https://new.example.com';
export const activeHash = 'a12e9b26bb61e1addf1ed29a0ea4ad85934d3ee085d496090da18f07230bf434';
export const newHash = '6d7a1b79071879a34fd36db44dc600fc2c9d3f0e17c30853967e853fe5f34410';
export const activeInterface: Interface = {version: '1.0.0', runtime: '1.0.0', sha256: activeHash};
export const newInterface: Interface = {version: '1.0.0', runtime: '1.0.0', sha256: newHash};
export const activeConnection: Connection = {server, sha256: activeHash, servers: [server]};

export interface MockOptions {
	connection?: Connection | null;
	manifest?: Interface;
	checkError?: Failure;
	checkResponse?: string;
	installResult?: string;
	disconnectResult?: string;
	verifyResult?: Verification;
	deferCheck?: boolean;
	deferInstall?: boolean;
	onEvent?: (event: string) => void;
}

export function createUpdatesMock(options: MockOptions = {}) {
	let saved = options.connection ?? null;
	let manifest = options.manifest ?? newInterface;
	let generation = 0;
	const events: string[] = [];
	let releaseCheck = () => {};
	let releaseInstall = () => {};
	const checkGate = new Promise<void>(resolve => {
		releaseCheck = resolve;
	});
	const installGate = new Promise<void>(resolve => {
		releaseInstall = resolve;
	});
	const record = (event: string) => {
		events.push(event);
		options.onEvent?.(event);
	};
	const updates: Updates = {
		connection: () => {
			record('connection');
			return JSON.stringify(saved) ?? 'null';
		},
		check: async (address: string) => {
			record(`check:${address}`);
			if (options.deferCheck) await checkGate;
			if (options.checkResponse !== undefined) return options.checkResponse;
			return options.checkError ? JSON.stringify({error: options.checkError}) : JSON.stringify(manifest);
		},
		install: async (address: string, sha256: string) => {
			const attempt = ++generation;
			record(`install:${address}:${sha256}`);
			if (options.deferInstall) await installGate;
			const result = attempt === generation ? (options.installResult ?? 'ok') : 'stale';
			if (result === 'ok') {
				saved = {server: address, sha256, servers: [address, ...(saved?.servers ?? []).filter(other => other !== address)]};
			}
			record(`install:${result}`);
			return result;
		},
		disconnect: () => {
			generation++;
			const result = options.disconnectResult ?? 'ok';
			if (result === 'ok' && saved) saved = {...saved, sha256: ''};
			record(`disconnect:${result}`);
			return result;
		},
		verify: () => {
			const result = options.verifyResult ?? 'ok';
			record(`verify:${result}`);
			return result;
		},
	};
	return {
		updates,
		events,
		saved: () => saved,
		setManifest: (next: Interface) => {
			manifest = next;
		},
		releaseCheck: () => releaseCheck(),
		releaseInstall: () => releaseInstall(),
	};
}
