import {edits} from './edits.ts';
import {environment} from './environment.ts';
import {record, report, test} from './report.ts';
import {api, forget, signIn, token} from './session.ts';
import {loadModels, stream} from './stream.ts';

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = element('status');
const select = element<HTMLSelectElement>('model');
const violations = new Set<string>();
const TELEMETRY = 'https://telemetryservice.firstpartyapps.oaspapps.com';

function recordViolations(): void {
	const unexpected = [...violations].some(violation => !violation.includes(TELEMETRY));
	record('csp-violations', unexpected ? 'fail' : violations.size ? 'info' : 'pass', violations.size ? [...violations] : 'None so far');
}

document.addEventListener('securitypolicyviolation', event => {
	violations.add(`${event.effectiveDirective} ${event.blockedURI}`);
	recordViolations();
});

function button(id: string, run: () => Promise<unknown>): void {
	const target = element<HTMLButtonElement>(id);
	target.addEventListener('click', async () => {
		target.disabled = true;
		status.textContent = 'Running…';
		try {
			status.textContent = String((await run()) ?? 'Finished.');
		} catch (error) {
			status.textContent = String(error);
		} finally {
			target.disabled = false;
		}
	});
}

async function checkToken(id: string): Promise<void> {
	await test(id, async () => {
		const me = await api('/api/v1/users/@me');
		if (!me.ok) throw new Error(`The token was refused (${me.status})`);
		const cookie = await fetch('/api/v1/users/@me', {credentials: 'include'});
		record('cookie-in-pane', 'info', cookie.ok ? 'The normal session cookie works in the pane' : `Signed in, but the normal session cookie does not work in the pane (${cookie.status})`);
		await loadModels(select);
		return 'The token works in the pane';
	});
}

await Office.onReady();
recordViolations();

button('run-environment', environment);
button('sign-in', async () => {
	await test('dialog', async () => {
		await signIn();
		return 'The dialog returned a token';
	});
	if (token()) await checkToken('token');
});
button('sign-out', async () => forget());
button('run-stream', () => stream(select.value, element('answer')));
button('run-edits', edits);
button('save', async () => {
	const response = await api('/office/api/results', {method: 'POST', body: JSON.stringify(report())});
	if (!response.ok) throw new Error(`Results were not saved (${response.status}). Use "Copy results".`);
	return `Saved as ${((await response.json()) as {file: string}).file}`;
});
button('copy', async () => {
	const text = JSON.stringify(report(), null, 2);
	try {
		await navigator.clipboard.writeText(text);
		return 'Copied.';
	} catch {
		element('answer').textContent = text;
		return 'Copying is blocked here. Select the text in the box above.';
	}
});

if (token()) await checkToken('still-signed-in');
status.textContent = 'Ready.';
