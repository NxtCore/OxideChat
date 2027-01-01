/// <reference types="office-js" />

const SIGN_IN_CLOSED = 12006;

/** Word on the web gives every site that embeds the pane a part of the storage for itself. */
const key = () => `${Office.context.partitionKey ?? ''}oxidechat-office-token`;

export const forgetToken = () => localStorage.removeItem(key());

/** Requests to the server carry the token of the pane and never the login cookie, which reaches the pane on some systems only. */
export function authorizeRequests() {
	const send = globalThis.fetch;
	globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(input instanceof Request ? input.url : input, location.href);
		if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return send(input, init);
		const token = localStorage.getItem(key());
		const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
		if (token) headers.set('Authorization', `Bearer ${token}`);
		return send(input, {...init, headers, credentials: 'omit'});
	};
}

export function signIn(): Promise<void> {
	return new Promise((resolve, reject) => {
		Office.context.ui.displayDialogAsync(`${location.origin}/office/sign-in.html`, {height: 70, width: 40, promptBeforeOpen: false}, opened => {
			if (opened.status !== Office.AsyncResultStatus.Succeeded) return reject(new Error(opened.error.message));
			const dialog = opened.value;
			dialog.addEventHandler(Office.EventType.DialogMessageReceived, event => {
				if (!('message' in event) || (event.origin && event.origin !== location.origin)) return;
				localStorage.setItem(key(), event.message);
				dialog.close();
				location.reload();
			});
			dialog.addEventHandler(Office.EventType.DialogEventReceived, event => {
				if ('error' in event && event.error === SIGN_IN_CLOSED) resolve();
				else reject(new Error('The sign-in window failed'));
			});
		});
	});
}

export function openPage(url: string) {
	if (Office.context.requirements.isSetSupported('OpenBrowserWindowApi', '1.1')) Office.context.ui.openBrowserWindow(url);
	else window.open(url, '_blank', 'noopener');
}
