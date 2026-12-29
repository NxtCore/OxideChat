import {isServerUnreachable} from './error';
import {sessionEpoch} from './inflight';

interface BootStore {
	bootState: 'idle' | 'booting' | 'server-starting' | 'online';
	retryCount: number;
	getMe(): Promise<void>;
}

const waiting = new Set<() => void>();

export function retryBoot() {
	for (const retry of waiting) retry();
}

export async function waitForBootRetry(store: BootStore, delay: number) {
	await new Promise<void>(resolve => {
		const finish = () => {
			clearTimeout(timer);
			waiting.delete(finish);
			resolve();
		};
		const timer = setTimeout(finish, delay);
		waiting.add(finish);
	});
	store.retryCount++;
}

export async function resolveAccount(store: BootStore, base: Promise<void> | null) {
	const session = sessionEpoch();
	let delay = 1000;
	let retrying = false;
	while (session === sessionEpoch()) {
		try {
			await store.getMe();
			if (session === sessionEpoch() && store.bootState === 'server-starting' && retrying) store.bootState = 'online';
			return;
		} catch (error) {
			if (!isServerUnreachable(error)) throw error;
			await base;
			if (session !== sessionEpoch()) return;
			retrying = true;
			store.bootState = 'server-starting';
			await waitForBootRetry(store, delay);
			delay = Math.min(delay * 2, 10000);
		}
	}
}
