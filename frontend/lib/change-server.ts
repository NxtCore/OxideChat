import {flushSessionStorage} from './browser';
import {useMainStore} from '../stores';
import {appText} from './app-text';
import {navigateTo} from './nuxt';
import {cancelPendingUpdate, disconnect, ShellError} from './shell';
import {toast} from './toast';

/** Signs out, so that the session does not stay open on the server, and goes back to the connect screen. */
export async function changeServer(): Promise<void> {
	cancelPendingUpdate();
	const store = useMainStore();
	const signedIn = store.auth.isAuthenticated;
	if (signedIn) {
		if (!(await store.logout())) return;
	} else store.resetUserData();
	if (!flushSessionStorage()) {
		if (signedIn) await navigateTo('/auth/login');
		return;
	}
	try {
		await disconnect();
	} catch (error) {
		toast.error(appText(error instanceof ShellError ? error.reason : 'failed'));
		if (signedIn) await navigateTo('/auth/login');
	}
}
