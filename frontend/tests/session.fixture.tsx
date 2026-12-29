import {mount, signal, Text, View} from 'nsh';
import {registerCredentialClear, registerStorageFlush, usePage} from '../lib/browser';
import {openPage} from '../lib/page';
import {createStores} from '../lib/pinia';
import BootScreen from '../components/BootScreen';
import {$fetch, useNuxtApp} from '../lib/nuxt';
import {useMainStore} from '../stores';
import {changeServer} from '../lib/change-server';
import {setUpdatesMock} from '../lib/shell';
import {createUpdatesMock} from './shell-mock';
import {saveChatDraft, loadChatDraft} from '../../legacy/utils/chatDraft';

usePage(await openPage());
createStores();
setUpdatesMock(createUpdatesMock().updates);
const store = useMainStore();
const status = signal('idle');
const credentials = signal('present');
const flushed = signal('pending');
let writable = true;
registerStorageFlush(() => {
	flushed.set(loadChatDraft('user', null) || localStorage.getItem('oxide-active-workspace') || 'purged');
	return writable;
});

async function boot(body = false) {
	if (body) {
		globalThis.fetch = async (_, options) => new Response(new ReadableStream({
			start(controller) {
				status.set('waiting');
				options?.signal?.addEventListener('abort', () => controller.error(new Error('timeout')));
			},
		}));
	} else {
		globalThis.fetch = (_, options) => new Promise((_resolve, reject) => {
			status.set('waiting');
			options?.signal?.addEventListener('abort', () => reject(new Error('timeout')));
		});
	}
	await $fetch('/api/v1/base').catch(() => status.set('timed out'));
}
registerCredentialClear(() => credentials.set('cleared'));
saveChatDraft('user', null, 'private');
localStorage.setItem('oxide-active-workspace', 'private');
useNuxtApp().$customFetch = (_url, options) => new Promise((_resolve, reject) => {
	status.set('waiting');
	options?.signal?.addEventListener('abort', () => reject(new Error('timeout')));
});

async function leave(signedIn: boolean) {
	store.auth.isAuthenticated = signedIn;
	if (signedIn) await store.logout();
	else await changeServer();
	status.set(JSON.stringify([store.auth.isAuthenticated, loadChatDraft('user', null), localStorage.getItem('oxide-active-workspace')]));
}

mount(() => (
	<View>
		<Text testID="logout" onPress={() => void leave(true)}>Logout</Text>
		<Text testID="change" onPress={() => void leave(false)}>Change</Text>
		<Text testID="status">{status()}</Text>
		<Text testID="credentials">{credentials()}</Text>
		<Text testID="flushed">{flushed()}</Text>
		<Text testID="boot" onPress={() => void boot()}>Boot</Text>
		<Text testID="body" onPress={() => void boot(true)}>Body</Text>
		<Text testID="storage" onPress={() => (writable = !writable)}>Toggle storage</Text>
		<BootScreen />
	</View>
));
