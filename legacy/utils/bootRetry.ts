import {isServerUnreachable} from './error';
import {inflight, sessionEpoch} from './inflight';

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

interface LocaleStore extends BootStore {
	i18nReady: boolean;
	ensureI18n(language: string): Promise<void>;
}

export function resolveLocale(store: LocaleStore, language: string) {
	return inflight(`boot-locale:${language}`, async () => {
		const session = sessionEpoch();
		let delay = 1000;
		await store.ensureI18n(language);
		while (session === sessionEpoch() && !store.i18nReady) {
			store.bootState = 'server-starting';
			await waitForBootRetry(store, delay);
			if (session !== sessionEpoch()) return;
			await store.ensureI18n(language);
			delay = Math.min(delay * 2, 10000);
		}
		if (session === sessionEpoch() && store.bootState === 'server-starting') store.bootState = 'online';
	});
}
