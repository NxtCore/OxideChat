const LOCAL = /^(localhost|127\.|(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+(:|\/|$)|\[|[^.:/]+(:\d+)?(\/|$)|[^/:]+\.(local|lan|home|internal)(:|\/|$))/i;

/** The origin of the server a user typed: `https` unless the address is one of a private network. */
export function serverAddress(text: string): string | null {
	const typed = text.trim();
	try {
		const url = new URL(/^[a-z]+:\/\//i.test(typed) ? typed : `${LOCAL.test(typed) ? 'http' : 'https'}://${typed}`);
		return /^https?:$/.test(url.protocol) && url.hostname && !url.username ? url.origin : null;
	} catch {
		return null;
	}
}

export const isPlainHttp = (server: string | null) => !!server && /^http:\/\/(?!localhost|127\.|\[::1\])/.test(server);

export function newerThan(version: string, other: string): boolean {
	const [a, b] = [version, other].map(text => text.split('-')[0]!.split('.').map(Number));
	const at = a!.findIndex((part, index) => part !== b![index]);
	return at >= 0 && a![at]! > b![at]!;
}
