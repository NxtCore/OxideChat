const RETURN_PATH = /^\/(?!\/)[\w\-./~%?=&]{0,511}$/;

/** The page to open after signing in; `/` for anything that could lead to another host. `OAuthInitParams::return_path` in the backend follows the same rule. */
export function safeRedirect(value: unknown): string {
	return typeof value === 'string' && RETURN_PATH.test(value) ? value : '/';
}

/** Adds the page to return to after signing in to a sign-in address, unless it is the start page. */
export function withRedirect(url: string, value: unknown): string {
	const path = safeRedirect(value);
	return path === '/' ? url : `${url}?redirect=${encodeURIComponent(path)}`;
}
