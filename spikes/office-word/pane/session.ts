const key = () => `${Office.context?.partitionKey ?? ''}office-word-spike`;

export const token = (): string | null => localStorage.getItem(key());
export const forget = (): void => localStorage.removeItem(key());

export function api(path: string, init: RequestInit = {}): Promise<Response> {
	const headers = new Headers(init.headers);
	const current = token();
	if (current) headers.set('Authorization', `Bearer ${current}`);
	if (init.body) headers.set('Content-Type', 'application/json');
	return fetch(path, {...init, headers, credentials: 'omit'});
}

export function signIn(): Promise<void> {
	return new Promise((resolve, reject) => {
		Office.context.ui.displayDialogAsync(`${location.origin}/office/auth.html`, {height: 70, width: 40, promptBeforeOpen: false}, opened => {
			if (opened.status !== Office.AsyncResultStatus.Succeeded) {
				reject(new Error(`${opened.error.code} ${opened.error.message}`));
				return;
			}
			const dialog = opened.value;
			dialog.addEventHandler(Office.EventType.DialogMessageReceived, event => {
				if (!('message' in event) || (event.origin && event.origin !== location.origin)) return;
				const message = JSON.parse(event.message) as {type?: string; token?: string};
				if (message.type !== 'spike-session' || !message.token) return;
				localStorage.setItem(key(), message.token);
				dialog.close();
				resolve();
			});
			dialog.addEventHandler(Office.EventType.DialogEventReceived, event => {
				reject(new Error(`The sign-in window closed (${'error' in event ? event.error : 'unknown'})`));
			});
		});
	});
}
