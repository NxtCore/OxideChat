import type {BrowserContext, Page} from '@playwright/test';

interface StandInParagraph {
	text: string;
	/** The text without the words a tracked change deleted. */
	current?: string;
	style?: string;
	/** The sample text of a form field that is still empty and fills the paragraph. */
	sample?: string;
}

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
	const shown = window as unknown as {wordSelection: string; wordParagraphs: StandInParagraph[]};
	const reviewed = ({text, current = text}: StandInParagraph) => ({value: current});
	const collection = (items: unknown[]) => ({
		items,
		load() {
			return this;
		},
	});
	const ooxml = (text: string) =>
		`<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:sdt><w:sdtContent><w:r><w:t>${text}</w:t></w:r></w:sdtContent></w:sdt></w:p></w:body></pkg:package>`;
	const body = {
		getContentControls: () =>
			collection(
				shown.wordParagraphs.flatMap(({sample}, index) =>
					sample ? [{text: '', placeholderText: sample, getRange: () => ({paragraphs: collection([body.paragraphs.items[index]])})}] : []
				)
			),
		get paragraphs(): {items: unknown[]} {
			const items = shown.wordParagraphs.map((paragraph, index) => ({
				uniqueLocalId: `${String(index + 1).padStart(8, '0')}-0000-4000-8000-000000000000`,
				text: paragraph.text,
				styleBuiltIn: paragraph.style ?? 'Normal',
				outlineLevel: 10,
				tableNestingLevel: 0,
				getReviewedText: () => reviewed(paragraph),
				getOoxml: () => ({value: ooxml(paragraph.sample ?? paragraph.text)}),
			}));
			return collection(items);
		},
		getReviewedText: (version: string) => ({
			value: shown.wordParagraphs.map(paragraph => (version === 'Original' ? paragraph.text : reviewed(paragraph).value)).join('\r'),
		}),
	};
	Object.assign(window, {
		wordSelection: '',
		wordParagraphs: [],
		Word: {
			run: (batch: (context: unknown) => Promise<unknown>) =>
				batch({
					document: {
						body,
						getSelection: () => ({
							getReviewedText: () => ({value: shown.wordSelection}),
							getContentControls: () => collection([]),
							parentContentControlOrNullObject: {...collection([]), isNullObject: true},
						}),
					},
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

export async function openDocument(page: Page, paragraphs: StandInParagraph[]) {
	await page.evaluate(wordParagraphs => Object.assign(window, {wordParagraphs}), paragraphs);
}
