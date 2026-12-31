const status = document.getElementById('status')!;

await Office.onReady();
const response = await fetch('/office/api/session', {method: 'POST', headers: {'X-Office-Spike': '1'}});
if (response.status === 401) {
	location.href = `/auth/login?redirect=${encodeURIComponent('/office/auth.html')}`;
} else if (response.ok) {
	const {token} = (await response.json()) as {token: string};
	Office.context.ui.messageParent(JSON.stringify({type: 'spike-session', token}), {targetOrigin: location.origin});
	status.textContent = 'Signed in. You can close this window.';
} else {
	status.textContent = `Sign-in failed (${response.status}).`;
}
export {};
