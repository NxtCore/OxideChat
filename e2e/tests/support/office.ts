import type {BrowserContext} from '@playwright/test';

/** The parts of Office.js the pane uses, including that it takes the browser's history away. */
const standIn = () => {
	Object.assign(history, {pushState: null, replaceState: null});
	const ui = {
		displayDialogAsync(url: string, _options: unknown, opened: (result: unknown) => void) {
			const handlers: Record<string, (event: unknown) => void> = {};
			const dialog = window.open(url, '_blank', 'width=600,height=700')!;
			window.addEventListener('message', event => {
				if (event.source === dialog) handlers.message?.({message: event.data, origin: event.origin});
			});
			opened({status: 'succeeded', value: {addEventHandler: (type: string, handler: (event: unknown) => void) => (handlers[type] = handler), close: () => dialog.close()}});
		},
		messageParent: (message: string, {targetOrigin}: {targetOrigin: string}) => window.opener.postMessage(message, targetOrigin),
	};
	Object.assign(window, {
		wordSelection: '',
		Word: {
			run: (batch: (context: unknown) => Promise<unknown>) =>
				batch({
					document: {getSelection: () => ({getReviewedText: () => ({value: (window as unknown as {wordSelection: string}).wordSelection})})},
					sync: async () => {},
				}),
		},
		Office: {
			AsyncResultStatus: {Succeeded: 'succeeded'},
			EventType: {DialogMessageReceived: 'message', DialogEventReceived: 'event'},
			onReady: async () => ({host: 'Word'}),
			context: {partitionKey: 'e2e-', requirements: {isSetSupported: () => false}, ui},
		},
	});
};

export async function serveOfficeJs(context: BrowserContext) {
	await context.route('https://appsforoffice.microsoft.com/**', route => route.fulfill({contentType: 'text/javascript', body: `(${standIn})()`}));
}
