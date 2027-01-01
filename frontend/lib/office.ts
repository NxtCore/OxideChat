/** What the task pane of the Office add-in does in its own way. It sets this before the app starts; everywhere else there is none. */
export interface OfficePane {
	/** The Office app that shows the pane; it decides which tools the model gets. */
	app: 'word';
	/** Runs a tool of the app on the open document. It makes no further change once `isRunning` says that the reply has ended. */
	runTool: (name: string, args: any, isRunning: () => boolean) => Promise<unknown>;
	/** Lets the user sign in in a window of its own, then reloads the pane. Rejects when the window cannot open. */
	signIn: () => Promise<void>;
	/** Opens a page in the user's browser. */
	openPage: (url: string) => void;
}

let pane: OfficePane | undefined;

export const office = () => pane;

export function startOffice(own: OfficePane) {
	pane = own;
}
