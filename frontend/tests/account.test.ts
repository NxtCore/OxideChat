import {expect, test} from 'nsh/test';
import {useNuxtApp} from '../lib/nuxt';
import {useModelStore} from '../stores/modelStore';
import {useDeveloperStore} from '../stores/developerStore';
import {clearInflight} from '../../legacy/utils/inflight';

test('late provider options leave the selected model and its provider lock alone', async () => {
	const model = useModelStore();
	const select = (id: string) => {
		model.selectedModel = {id, capabilities: []} as typeof model.selectedModel;
	};
	let finish!: () => void;
	const slow = new Promise<void>(resolve => (finish = resolve));
	let requests = 0;
	useNuxtApp().$customFetch = (async (path: string) => {
		requests++;
		const id = path.split('/').at(-2);
		if (id === 'first') await slow;
		return {options: id === 'empty' ? [] : [{provider_slug: id}]};
	}) as ReturnType<typeof useNuxtApp>['$customFetch'];
	select('first');
	const pending = model.loadProviderOptions();
	select('second');
	await model.loadProviderOptions();
	model.setProviderSelection('second', 'lock');
	finish();
	await pending;
	expect(model.providerOptions[0]?.provider_slug).toBe('second');
	expect(model.selectedProviderSlug).toBe('second');
	select('empty');
	await model.loadProviderOptions();
	await model.loadProviderOptions();
	select('first');
	await model.loadProviderOptions();
	expect(model.providerOptions[0]?.provider_slug).toBe('first');
	expect(requests).toBe(3);
});

test('a late developer error cannot end another session’s pending load', async () => {
	const store = useDeveloperStore();
	let fail!: () => void;
	useNuxtApp().$customFetch = () => new Promise((_resolve, reject) => {
		fail = () => reject(new Error('previous user'));
	});
	const pending = store.load().catch(() => {});
	clearInflight();
	store.$reset();
	store.loading = true;
	fail();
	await pending;
	expect(store.error).toBeNull();
	expect(store.loading).toBe(true);
});

test('a late theme import cannot apply a previous account’s theme', async () => {
	const {useThemeStore} = await import('../stores/theme');
	const {usePage} = await import('../lib/browser');
	usePage({matchMedia: () => ({matches: false})});
	const theme = useThemeStore();
	const previous = globalThis.fetch;
	let finish!: () => void;
	const wait = new Promise<void>(resolve => (finish = resolve));
	try {
		globalThis.fetch = async () => {
			await wait;
			return new Response(JSON.stringify({name: 'private', cssVars: {light: {primary: 'red'}}}));
		};
		const pending = theme.importTheme('https://tweakcn.com/themes/private');
		clearInflight();
		finish();
		await pending;
		expect(theme.customThemeUrls.length).toBe(0);
		expect(theme.fetchedThemes.length).toBe(0);
		expect(theme.selectedThemeUrl).toBeNull();
	} finally {
		globalThis.fetch = previous;
	}
});

test('reusing a chat list sequence after reset cannot complete the new load', async () => {
	const {useChatStore} = await import('../stores/chatStore');
	const chat = useChatStore();
	let finish!: () => void;
	const wait = new Promise<void>(resolve => (finish = resolve));
	useNuxtApp().$customFetch = async () => {
		await wait;
		throw new Error('previous account');
	};
	const pending = chat.fetchArchivedChats();
	clearInflight();
	chat.$reset();
	chat.archivedListSequence = 1;
	chat.archivedChatsLoading = true;
	finish();
	await pending;
	expect(chat.archivedChatsLoading).toBe(true);
	expect(chat.archivedLoadFailed).toBe(false);
});
