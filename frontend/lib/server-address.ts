const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isLoopback(hostname: string): boolean {
	const name = hostname.toLowerCase().replace(/^\[|\]$/g, '');
	if (name === 'localhost' || name === '::1') return true;
	const v4 = IPV4.exec(name);
	return !!v4 && Number(v4[1]) === 127;
}

export function serverAddress(text: string): string | null {
	const typed = text.trim();
	if (!typed) return null;
	try {
		const hasScheme = /^[a-z]+:\/\//i.test(typed);
		const url = new URL(hasScheme ? typed : `https://${typed}`);
		if (!/^https?:$/.test(url.protocol) || !url.hostname || url.username || url.password) return null;
		if (!hasScheme && isLoopback(url.hostname)) return new URL(`http://${typed}`).origin;
		return url.origin;
	} catch {
		try {
			const url = new URL(`http://${typed}`);
			if (!url.hostname || url.username || url.password) return null;
			return isLoopback(url.hostname) ? url.origin : null;
		} catch {
			return null;
		}
	}
}

export const isPlainHttp = (server: string | null) => {
	if (!server || !server.startsWith('http://')) return false;
	try {
		return !isLoopback(new URL(server).hostname);
	} catch {
		return true;
	}
};

export function newerThan(version: string, other: string): boolean {
	const [a, b] = [version, other].map(text => text.split('-')[0]!.split('.').map(Number));
	const at = a!.findIndex((part, index) => part !== b![index]);
	return at >= 0 && a![at]! > b![at]!;
}
