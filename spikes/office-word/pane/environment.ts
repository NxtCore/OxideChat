import {check, record, test} from './report.ts';

declare global {
	interface Window {
		savedHistory: Pick<History, 'pushState' | 'replaceState'>;
	}
}

const WORD_SETS = ['1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.7', '1.8', '1.9'];

export async function environment(): Promise<void> {
	const supports = (set: string) => WORD_SETS.filter(version => Office.context.requirements.isSetSupported(set, version));
	record('host', Office.context.host === Office.HostType.Word ? 'pass' : 'fail', {
		host: Office.context.host,
		platform: Office.context.platform,
		version: Office.context.diagnostics?.version,
		userAgent: navigator.userAgent,
		wordApi: supports('WordApi'),
		wordApiDesktop: supports('WordApiDesktop'),
	});

	const ancestors = (location as Location & {ancestorOrigins?: DOMStringList}).ancestorOrigins;
	record('frame', 'info', {framed: window.parent !== window, ancestors: ancestors ? [...ancestors] : 'not reported by this browser'});

	let parent = 'readable';
	try {
		void window.parent.document.title;
	} catch (error) {
		parent = `throws ${(error as Error).name}`;
	}
	record('window-parent', 'info', parent);

	record('history-after-office-js', 'info', {pushState: typeof history.pushState, replaceState: typeof history.replaceState});
	await test('history-restored', async () => {
		history.pushState ??= window.savedHistory.pushState;
		history.replaceState ??= window.savedHistory.replaceState;
		const before = location.href;
		history.replaceState(null, '', `${location.pathname}?restored=1${location.hash}`);
		check(location.search.includes('restored=1'), location.href);
		history.replaceState(null, '', before);
		return 'Saved functions still work after they are put back';
	});

	await test('storage', async () => {
		localStorage.setItem('spike-probe', '1');
		check(localStorage.getItem('spike-probe') === '1', 'localStorage did not keep the value');
		localStorage.removeItem('spike-probe');
		return {partitionKey: Office.context.partitionKey === undefined ? 'undefined' : 'set'};
	});

	await test('cookie-sign-in', async () => {
		const response = await fetch('/api/v1/users/@me', {credentials: 'include'});
		record('cookie-in-pane', 'info', response.ok ? 'The normal session cookie works in the pane' : `The normal session cookie does not work in the pane (${response.status})`);
		return 'Checked';
	});

	await test('app-refuses-framing', async () => {
		const response = await fetch('/', {credentials: 'omit'});
		const frameOptions = response.headers.get('x-frame-options');
		const policy = /frame-ancestors[^;]*/.exec(response.headers.get('content-security-policy') ?? '')?.[0];
		check(frameOptions === 'DENY' || policy === "frame-ancestors 'none'", {frameOptions, policy});
		return {frameOptions, policy};
	});
}
