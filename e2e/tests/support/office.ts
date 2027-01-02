import type {BrowserContext, Page} from '@playwright/test';
import {fakeWord} from '../../../frontend/web/office/fakeWord';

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
			opened({
				status: 'succeeded',
				value: {addEventHandler: (type: string, handler: (event: unknown) => void) => (handlers[type] = handler), close: () => dialog.close()},
			});
		},
		messageParent: (message: string, {targetOrigin}: {targetOrigin: string}) => window.opener.postMessage(message, targetOrigin),
	};
	Object.assign(window, {
		Office: {
			AsyncResultStatus: {Succeeded: 'succeeded'},
			EventType: {DialogMessageReceived: 'message', DialogEventReceived: 'event'},
			onReady: async () => ({host: 'Word'}),
			context: {partitionKey: 'e2e-', requirements: {isSetSupported: (name: string, version: string) => `${name} ${version}` === 'WordApiDesktop 1.2'}, ui},
		},
	});
};

export async function serveOfficeJs(context: BrowserContext) {
	await context.route('https://appsforoffice.microsoft.com/**', route =>
		route.fulfill({contentType: 'text/javascript', body: `(${standIn})(); (${fakeWord})(window);`})
	);
}

/** Opens a document in the stand-in for Word, in the notation of `fakeWord`, with `selected` as the selected text. */
export async function openDocument(page: Page, paragraphs: string[], selected?: string) {
	await page.evaluate(([texts, text]) => (window as any).wordDocument.open(texts, text), [paragraphs, selected] as const);
}

export const readDocument = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).wordDocument.read());

export async function addTextBox(page: Page, paragraphs: string[]) {
	await page.evaluate(texts => void (window as any).wordDocument.addTextBox(texts), paragraphs);
}

export const readTextBoxes = (page: Page): Promise<string[][]> => page.evaluate(() => (window as any).wordDocument.readTextBoxes());

export async function addHeader(page: Page, paragraphs: string[]) {
	await page.evaluate(texts => void (window as any).wordDocument.addHeader(texts), paragraphs);
}

export const readHeaders = (page: Page): Promise<string[][]> => page.evaluate(() => (window as any).wordDocument.readHeaders());

/** Adds another person's comment on these words of the document. */
export async function addComment(page: Page, words: string, text: string) {
	await page.evaluate(([about, comment]) => (window as any).wordDocument.addComment(about, comment), [words, text] as const);
}

export const readComments = (page: Page): Promise<object[]> => page.evaluate(() => (window as any).wordDocument.readComments());
