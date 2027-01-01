/// <reference types="office-js" />

const FAILED = {
	en: 'The sign-in failed. Close this window and try again.',
	de: 'Die Anmeldung ist fehlgeschlagen. Schließe dieses Fenster und versuche es erneut.',
};

/** Hands the pane a token of its own, once the user is signed in in this window. */
async function signIn() {
	await Office.onReady();
	const response = await fetch('/api/v1/office/sessions', {method: 'POST'});
	if (response.status === 401) return location.replace(`/auth/login?redirect=${location.pathname}`);
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const {token} = await response.json();
	Office.context.ui.messageParent(token, {targetOrigin: location.origin});
}

signIn().catch(error => {
	console.error('The sign-in failed:', error);
	const language = navigator.language.startsWith('de') ? 'de' : 'en';
	document.documentElement.lang = language;
	document.querySelector('#status')!.textContent = FAILED[language];
});
