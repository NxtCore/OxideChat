import {flushSessionStorage} from './browser';
import {useMainStore} from '../stores';
import {appText} from './app-text';
import {navigateTo} from './nuxt';
import {pauseUpdates, disconnect, ShellError} from './shell';
import {toast} from './toast';

/** Signs out, so that the session does not stay open on the server, and goes back to the connect screen. */
export async function changeServer(): Promise<void> {
	const resume = pauseUpdates();
	const store = useMainStore();
	const signedIn = store.auth.isAuthenticated;
	if (signedIn) {
		if (!(await store.logout())) {
			resume?.();
			return;
		}
	} else store.resetUserData();
	if (!flushSessionStorage()) {
		resume?.();
		if (signedIn) await navigateTo('/auth/login');
		return;
	}
	try {
		await disconnect();
	} catch (error) {
		resume?.();
		toast.error(appText(error instanceof ShellError ? error.reason : 'failed'));
		if (signedIn) await navigateTo('/auth/login');
	}
}
