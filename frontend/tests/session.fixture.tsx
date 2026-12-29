import {mount, signal, Text, View} from 'nsh';
import {registerCredentialClear, registerStorageFlush, usePage} from '../lib/browser';
import {openPage} from '../lib/page';
import {createStores} from '../lib/pinia';
import BootScreen from '../components/BootScreen';
import {$fetch, useNuxtApp} from '../lib/nuxt';
import {useModelStore} from '../stores/modelStore';
import {useMainStore} from '../stores';
import {changeServer} from '../lib/change-server';
import {connect, followServer, onLeave, setUpdatesMock} from '../lib/shell';
import {activeConnection, activeInterface, createUpdatesMock, newInterface} from './shell-mock';
import {saveChatDraft, loadChatDraft} from '../../legacy/utils/chatDraft';

usePage(await openPage());
createStores();
const checks = signal(0);
const update = createUpdatesMock({
	deferInstall: true,
	manifest: activeInterface,
	connection: activeConnection,
	onEvent(event) {
		if (event.startsWith('check:')) checks.update(count => count + 1);
	},
});
setUpdatesMock(update.updates);
const failed = signal(false);
followServer(activeConnection, accept => accept(), () => failed.set(true));
const store = useMainStore();
const status = signal('idle');
const credentials = signal('present');
const flushed = signal('pending');
let writable = true;
onLeave(() => writable);
registerStorageFlush(() => {
	flushed.set(loadChatDraft('user', null) || localStorage.getItem('oxide-active-workspace') || 'purged');
	return writable;
});

async function boot(body = false, path = '/api/v1/base') {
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
	await $fetch(path).catch(() => status.set('timed out'));
}
registerCredentialClear(() => credentials.set('cleared'));
saveChatDraft('user', null, 'private');
localStorage.setItem('oxide-active-workspace', 'private');
useNuxtApp().$customFetch = (_url, options) => new Promise((_resolve, reject) => {
	status.set('waiting');
	options?.signal?.addEventListener('abort', () => reject(new Error('timeout')));
});

async function refreshProviderOptions() {
	const models = useModelStore();
	const model = {id: 'first', model_id: 'first'};
	models.selectedModel = model;
	let calls = 0;
	let release!: () => void;
	const wait = new Promise<void>(resolve => (release = resolve));
	useNuxtApp().$customFetch = async path => {
		if (!path.includes('provider-options')) return {items: [model]};
		const provider_name = ++calls === 1 ? 'before' : 'after';
		await wait;
		return {options: [{provider_name}]};
	};
	const old = models.loadProviderOptions();
	models.stale = true;
	await models.fetchModels({skipDefaultReset: true});
	const fresh = models.loadProviderOptions();
	release();
	await Promise.all([old, fresh]);
	status.set(models.providerOptions[0]?.provider_name ?? 'missing');
}

async function lookup() {
	const paths: string[] = [];
	let release!: () => void;
	const wait = new Promise<void>(resolve => (release = resolve));
	useNuxtApp().$customFetch = async path => {
		paths.push(path);
		await wait;
		return {items: []};
	};
	const pending = useModelStore().findModelByKey('previous');
	store.resetUserData();
	release();
	await pending;
	status.set(JSON.stringify(paths));
}

async function leave(signedIn: boolean) {
	store.auth.isAuthenticated = signedIn;
	if (signedIn) await store.logout();
	else await changeServer();
	status.set(JSON.stringify([store.auth.isAuthenticated, loadChatDraft('user', null), localStorage.getItem('oxide-active-workspace')]));
}

mount(() => (
	<View>
		<Text testID="checks">{String(checks())}</Text>
		<Text testID="logout" onPress={() => void leave(true)}>Logout</Text>
		<Text testID="change" onPress={() => void leave(false)}>Change</Text>
		<Text testID="status">{status()}</Text>
		<Text testID="credentials">{credentials()}</Text>
		<Text testID="flushed">{flushed()}</Text>
		<Text testID="boot" onPress={() => void boot()}>Boot</Text>
		<Text testID="body" onPress={() => void boot(true)}>Body</Text>
		<Text testID="chat" onPress={() => void boot(true, '/api/v1/chats/abc')}>Chat</Text>
		<Text testID="offer" onPress={() => update.setManifest(newInterface)}>{failed() ? 'failed' : 'offer'}</Text>
		<Text testID="install" onPress={() => void connect('https://new.example.com')}>Install</Text>
		<Text testID="finish-install" onPress={update.releaseInstall}>Finish install</Text>
		<Text testID="switch" onPress={() => {
			store.auth.isAuthenticated = true;
			void changeServer();
			update.releaseInstall();
		}}>Switch</Text>
		<Text testID="options" onPress={() => void refreshProviderOptions()}>Refresh</Text>
		<Text testID="lookup" onPress={() => void lookup()}>Lookup</Text>
		<Text testID="storage" onPress={() => (writable = !writable)}>Toggle storage</Text>
		<BootScreen />
	</View>
));
