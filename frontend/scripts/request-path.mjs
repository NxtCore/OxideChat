import {posix} from 'node:path';

/** The path of a request as one below the root of the server, or `null` when it is malformed. A backslash separates folders on Windows, so it counts before `..` is resolved. */
export function requestPath(url) {
	try {
		const path = decodeURIComponent(new URL(url, 'http://x').pathname).replaceAll('\\', '/');
		return path.includes('\0') ? null : posix.normalize(`/${path}`).replace(/^\/+/, '/');
	} catch {
		return null;
	}
}
