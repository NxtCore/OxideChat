import type {SyncStorage} from './host-storage';

const KEY = 'oxide-local-access';

function allowedIn(storage: SyncStorage): string[] {
	try {
		const saved = JSON.parse(storage.getItem(KEY) ?? '[]');
		return Array.isArray(saved) ? saved.filter(item => typeof item === 'string') : [];
	} catch {
		return [];
	}
}

/** `ask` once per local origin: a yes is kept with the server's data, a no until the app starts again. */
export function localAccess(storage: SyncStorage, ask: (origin: string) => Promise<boolean>): (url: URL) => Promise<boolean> {
	const answers = new Map<string, Promise<boolean>>();
	return ({origin}) => {
		if (allowedIn(storage).includes(origin)) return Promise.resolve(true);
		let answer = answers.get(origin);
		if (!answer) {
			answer = ask(origin).then(
				yes => {
					if (yes) storage.setItem(KEY, JSON.stringify([...allowedIn(storage), origin]));
					return yes;
				},
				() => false
			);
			answers.set(origin, answer);
		}
		return answer;
	};
}
