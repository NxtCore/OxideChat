import {beforeEach, describe, expect, it, mock} from 'bun:test';
import {createPinia, setActivePinia} from 'pinia';
import {clearInflight, inflight} from './inflight';
import {clearChatDraft} from './chatDraft';
import {baseModelId} from './presets';
import {editDraft, emptyDraft, sendNewChat, startDraftUpload, takeNewDraft} from './composerDraft';

mock.module('nuxt/app', () => ({clearNuxtState: () => {}}));

const {clearChatStoreCaches, useChatStore} = await import('../stores/chatStore');
const {useKnowledgeStore} = await import('../stores/knowledgeStore');
const {useMcpConnectionStore} = await import('../stores/mcpConnectionStore');
const {useModelStore} = await import('../stores/modelStore');
const {useMainStore} = await import('../stores/index');

interface Deferred<T> {
	promise: Promise<T>;
	resolve: (value: T) => void;
	reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return {promise, resolve, reject};
}

function makeModel(key: string) {
	return {id: key, model_id: key, display_name: key, capabilities: [], preset: null, level: null} as any;
}

function makeResponse(id: string, content = id, modelKey: string | null = null) {
	return {
		chat: {id, title: id, sampling: {}, is_temporary: false},
		messages: [
			{
				id: `message-${id}-${content}`,
				chat_id: id,
				role: 'assistant',
				content,
				model_key: modelKey,
				request_settings: {enabled_tools: [`tool-${content}`]},
				usage_details: {input_tokens: 1, output_tokens: 2},
			},
		],
		knowledge_base_ids: [`knowledge-${id}`],
		excluded_mcp_connection_ids: [`mcp-${id}`],
	} as any;
}

const route = {path: '/'};
const router = {
	currentRoute: {value: route},
	push: mock(async (to: string) => {
		route.path = to;
	}),
	replace: mock(async (to: string) => {
		route.path = to;
	}),
};
let fetchImpl: (path: string, options?: any) => Promise<any>;

beforeEach(() => {
	setActivePinia(createPinia());
	(globalThis as any).inflight = inflight;
	(globalThis as any).baseModelId = baseModelId;
	clearInflight();
	clearChatStoreCaches();
	route.path = '/';
	router.push.mockClear();
	router.replace.mockClear();
	fetchImpl = async () => {
		throw new Error('unexpected fetch');
	};
	(globalThis as any).useRouter = () => router;
	(globalThis as any).clearChatDraft = clearChatDraft;
	(globalThis as any).useNuxtApp = () => ({ $customFetch: (path: string, options?: any) => fetchImpl(path, options)});
	const main = useMainStore();
	main.auth.user = {id: 'user-a'} as any;
	main.preferences = null;
	main.getTranslation = (key: string) => key;
	main.toast = mock(() => {});
	const model = useModelStore();
	model.models = [makeModel('default')];
	model.selectedModel = makeModel('default');
	model.findModelByKey = async (key: string) => makeModel(key);
});

describe('chat request identity', () => {
	it('ignores a late fork switch without refreshing the old chat or cancelling the current branch', async () => {
		const store = useChatStore();
		const fork = deferred<void>();
		const branch = deferred<any>();
		const loads: string[] = [];
		fetchImpl = async path => {
			if (path.endsWith('/switch-fork')) return fork.promise;
			if (path.endsWith('/branch')) return branch.promise;
			loads.push(path);
			return makeResponse('b');
		};
		route.path = '/chats/a';
		store.activeChat = makeResponse('a').chat;
		const switching = store.switchFork('a', 'message-a', 1);
		route.path = '/chats/b';
		await store.fetchChat('b');
		const branching = store.branchFromMessage('b', 'message-b');
		fork.resolve();
		expect(await switching).toBe(false);
		expect(loads).toEqual(['/api/v1/chats/b']);
		await store.fetchChat('b', {silent: true});
		branch.resolve({chat: makeResponse('branch').chat, prefill_content: 'branch draft'});
		await branching;
		expect(route.path).toBe('/chats/branch');
		expect(store.pendingBranchContent).toBe('branch draft');
	});

	it('an empty chat waits for the default model without retaining the old routing or tools', async () => {
		const store = useChatStore();
		const model = useModelStore();
		model.selectedModel = makeModel('old');
		model.selectedProviderSlug = 'private';
		model.providerRoutingMode = 'lock';
		model.enabledTools = ['old-tool'];
		useMainStore().preferences = {effective_default_model_key: 'remote', default_tools: ['default-tool']} as any;
		const pending = deferred<any>();
		const lookup = mock(() => pending.promise);
		model.findModelByKey = lookup;
		fetchImpl = async () => ({...makeResponse('empty'), messages: []});
		route.path = '/chats/empty';
		const loading = store.fetchChat('empty');
		expect(model.selectedModel).toBeNull();
		expect(model.enabledTools).toEqual([]);
		expect(model.selectedProviderSlug).toBeNull();
		expect(model.providerRoutingMode).toBe('prefer');
		pending.resolve(makeModel('remote'));
		await loading;
		expect(lookup).toHaveBeenCalledTimes(1);
		expect(model.selectedModel?.model_id).toBe('remote');
		expect(model.enabledTools).toEqual(['default-tool']);
	});

	it('discards an arena pick after navigation without reloading the previous chat', async () => {
		const store = useChatStore();
		route.path = '/chats/a';
		store.activeChat = makeResponse('a').chat;
		const round = {user_message_id: null, candidates: [], decided: false, stream_responses: false, show_reasoning: false};
		store.arenaRound = {...round, id: 'round-a'};
		const pending = deferred<any>();
		const paths: string[] = [];
		fetchImpl = path => {
			paths.push(path);
			return pending.promise;
		};
		const pick = store.pickArenaAnswer('a', 'winner');
		route.path = '/chats/b';
		store.activeChat = makeResponse('b').chat;
		store.arenaRound = {...round, id: 'round-b'};
		pending.resolve({id: 'round-a', candidates: [], winner_message_id: 'winner'});
		expect(await pick).toBeNull();
		expect(store.arenaRound?.id).toBe('round-b');
		expect(paths).toEqual(['/api/v1/chats/a/arena-rounds/round-a/pick']);
	});

	it('keeps B active when A responds and hydrates late', async () => {
		const store = useChatStore();
		const model = useModelStore();
		const aResponse = deferred<any>();
		const bResponse = deferred<any>();
		const aModel = deferred<any>();
		const aHydrating = deferred<void>();
		fetchImpl = path => (path.endsWith('/a') ? aResponse.promise : bResponse.promise);
		model.findModelByKey = key => {
			if (key === 'model-a') {
				aHydrating.resolve();
				return aModel.promise;
			}
			return Promise.resolve(makeModel(key));
		};

		route.path = '/chats/a';
		const aLoad = store.fetchChat('a');
		aResponse.resolve(makeResponse('a', 'from-a', 'model-a'));
		await aHydrating.promise;

		route.path = '/chats/b';
		const bLoad = store.fetchChat('b');
		bResponse.resolve(makeResponse('b', 'from-b', 'model-b'));
		await bLoad;
		aModel.resolve(makeModel('model-a'));
		await aLoad;

		expect(store.activeChat?.id).toBe('b');
		expect(store.messages[0]?.content).toBe('from-b');
		expect(model.selectedModel?.model_id).toBe('model-b');
		expect(model.enabledTools).toEqual(['tool-from-b']);
		expect(useKnowledgeStore().selected).toEqual(['knowledge-b']);
		expect(useMcpConnectionStore().excluded).toEqual(['mcp-b']);
		expect(store.messagesLoading).toBe(false);
	});

	it('does not let stale hydration repopulate composer state after a newer failure', async () => {
		const store = useChatStore();
		const model = useModelStore();
		const aResponse = deferred<any>();
		const aModel = deferred<any>();
		const aHydrating = deferred<void>();
		fetchImpl = path => (path.endsWith('/a') ? aResponse.promise : Promise.reject(Object.assign(new Error('B failed'), {statusCode: 500})));
		model.findModelByKey = key => {
			if (key === 'model-a') {
				aHydrating.resolve();
				return aModel.promise;
			}
			return Promise.resolve(makeModel(key));
		};

		route.path = '/chats/a';
		const aLoad = store.fetchChat('a');
		aResponse.resolve(makeResponse('a', 'from-a', 'model-a'));
		await aHydrating.promise;
		route.path = '/chats/b';
		await store.fetchChat('b');
		aModel.resolve(makeModel('model-a'));
		await aLoad;

		expect(store.activeChat).toBeNull();
		expect(store.chatLoadFailed).toBe(true);
		expect(model.selectedModel?.model_id).toBe('default');
		expect(model.enabledTools).toEqual([]);
	});

	it('preserves a manual selection made during a default model lookup', async () => {
		const model = useModelStore();
		const slow = deferred<any>();
		useMainStore().preferences = {effective_default_model_key: 'remote'} as any;
		model.findModelByKey = () => slow.promise;
		const loading = model.resetComposerToDefaults();
		model.setSelectedModel(makeModel('manual'));
		model.setProviderSelection('chosen', 'lock');
		model.enabledTools = ['chosen-tool'];
		slow.resolve(makeModel('remote'));
		await loading;
		expect(model.selectedModel?.model_id).toBe('manual');
		expect(model.selectedProviderSlug).toBe('chosen');
		expect(model.providerRoutingMode).toBe('lock');
		expect(model.enabledTools).toEqual(['chosen-tool']);
	});

	it('does not reset New Chat after a stale historical model lookup finishes', async () => {
		const store = useChatStore();
		const model = useModelStore();
		const lookup = deferred<any>();
		const started = deferred<void>();
		store.initialized = true;
		model.findModelByKey = () => {
			started.resolve();
			return lookup.promise;
		};
		fetchImpl = async () => makeResponse('old', 'reply', 'delayed');
		route.path = '/chats/old';
		const previous = store.fetchChat('old');
		await started.promise;
		route.path = '/';
		store.enterNewChat();
		model.setSelectedModel(makeModel('fresh'));
		model.setProviderSelection('chosen', 'lock');
		model.enabledTools = ['tool'];
		lookup.resolve(makeModel('delayed'));
		await previous;
		expect(model.selectedModel?.model_id).toBe('fresh');
		expect(model.selectedProviderSlug).toBe('chosen');
		expect(model.providerRoutingMode).toBe('lock');
		expect(model.enabledTools).toEqual(['tool']);
	});

	it('cancels orphaned composer hydration after navigation', async () => {
		const store = useChatStore();
		const model = useModelStore();
		const response = deferred<any>();
		const pendingModel = deferred<any>();
		const hydrating = deferred<void>();
		fetchImpl = () => response.promise;
		model.findModelByKey = key => {
			if (key === 'model-a') {
				hydrating.resolve();
				return pendingModel.promise;
			}
			return Promise.resolve(makeModel(key));
		};
		route.path = '/chats/a';
		const load = store.fetchChat('a');
		response.resolve(makeResponse('a', 'from-a', 'model-a'));
		await hydrating.promise;

		route.path = '/settings';
		pendingModel.resolve(makeModel('model-a'));
		await load;

		expect(model.selectedModel?.model_id).toBe('default');
		expect(model.enabledTools).toEqual([]);
	});

	it('ignores an older silent refresh after a newer load of the same chat', async () => {
		const store = useChatStore();
		const first = deferred<any>();
		const second = deferred<any>();
		const responses = [first, second];
		fetchImpl = () => responses.shift()!.promise;
		route.path = '/chats/a';
		store.activeChat = {id: 'a', sampling: {}} as any;

		const firstLoad = store.fetchChat('a', {silent: true});
		const secondLoad = store.fetchChat('a', {silent: true});
		second.resolve(makeResponse('a', 'new'));
		await secondLoad;
		first.resolve(makeResponse('a', 'old'));
		await firstLoad;

		expect(store.activeChat?.id).toBe('a');
		expect(store.messages[0]?.content).toBe('new');
		expect(useModelStore().enabledTools).toEqual(['tool-new']);
	});

	it('lets a silent refresh supersede an initial load of the same chat', async () => {
		const store = useChatStore();
		const initial = deferred<any>();
		const refresh = deferred<any>();
		const responses = [initial, refresh];
		fetchImpl = () => responses.shift()!.promise;
		route.path = '/chats/a';

		const initialLoad = store.fetchChat('a');
		const refreshLoad = store.fetchChat('a', {silent: true});
		refresh.resolve(makeResponse('a', 'refreshed'));
		await refreshLoad;
		initial.resolve(makeResponse('a', 'initial'));
		await initialLoad;

		expect(store.activeChat?.id).toBe('a');
		expect(store.messages[0]?.content).toBe('refreshed');
	});

	it('does not commit a response after navigation away', async () => {
		const store = useChatStore();
		const response = deferred<any>();
		fetchImpl = () => response.promise;
		route.path = '/chats/a';
		const load = store.fetchChat('a');
		route.path = '/';
		response.resolve(makeResponse('a'));
		await load;

		expect(store.activeChat).toBeNull();
		expect(store.messages).toEqual([]);
		expect(store.chatLoadFailed).toBe(false);
		expect(router.replace).not.toHaveBeenCalled();
	});

	it('does not revive a silent refresh after the active chat is cleared', async () => {
		const store = useChatStore();
		const response = deferred<any>();
		fetchImpl = () => response.promise;
		route.path = '/chats/a';
		store.activeChat = {id: 'a', sampling: {}} as any;
		const load = store.fetchChat('a', {silent: true});
		await store.setActiveChat(null);
		response.resolve(makeResponse('a', 'stale'));
		await load;

		expect(store.activeChat).toBeNull();
		expect(store.messages).toEqual([]);
	});

	it('clears a failed route load and allows a localized retry to recover', async () => {
		const store = useChatStore();
		let fail = true;
		fetchImpl = async () => {
			if (fail) throw Object.assign(new Error('unavailable'), {statusCode: 500});
			return makeResponse('a', 'recovered');
		};
		route.path = '/chats/a';

		expect(await store.fetchChat('a')).toBeNull();
		expect(store.activeChat).toBeNull();
		expect(store.messages).toEqual([]);
		expect(store.chatLoadFailed).toBe(true);

		fail = false;
		await store.fetchChat('a');
		expect(store.activeChat?.id).toBe('a');
		expect(store.messages[0]?.content).toBe('recovered');
		expect(store.chatLoadFailed).toBe(false);
		expect(router.replace).not.toHaveBeenCalled();
	});

	it('preserves the 404 leave behavior', async () => {
		const store = useChatStore();
		fetchImpl = async () => {
			throw Object.assign(new Error('missing'), {statusCode: 404});
		};
		route.path = '/chats/a';

		expect(await store.fetchChat('a')).toBeNull();
		expect(router.replace).toHaveBeenCalledWith('/');
		expect(store.activeChat).toBeNull();
		expect(store.chatLoadFailed).toBe(false);
	});
});

function submitNewDraft(store: ReturnType<typeof useChatStore>, mounted = true) {
	return sendNewChat(store, {
		userId: 'user-a',
		workspace: () => null,
		mounted: () => mounted,
		prepare: () => async () => false,
		showError: () => {},
		goHome: async () => true,
		transition: start => start(),
	});
}

describe('create navigation recovery', () => {
	for (const fails of [false, true]) {
		it(`consumes private settings once and preserves newer edits on background ${fails ? 'failure' : 'success'}`, async () => {
			const store = useChatStore();
			store.newDraft.sampling = {system_prompt: 'private'};
			store.newDraft.temporary = true;
			const pending = deferred<any>();
			const bodies: unknown[] = [];
			fetchImpl = async (path, options) => {
				bodies.push(options.body);
				return path.endsWith('/sampling') ? makeResponse('first').chat : pending.promise;
			};
			const creating = submitNewDraft(store, false);
			expect(store.newDraft.sampling).toEqual({});
			expect(store.newDraft.temporary).toBe(false);
			await store.saveSampling({system_prompt: 'new draft'});
			if (fails) pending.reject(new Error('creation failed'));
			else pending.resolve(makeResponse('first').chat);
			await creating;
			expect(store.newDraft.sampling).toEqual({system_prompt: 'new draft'});
			expect(store.newDraft.temporary).toBe(false);
			expect(bodies).toEqual(fails ? [{is_temporary: true}] : [{is_temporary: true}, {system_prompt: 'private'}]);
		});
	}

	for (const edit of ['text', 'attachment', 'toggle twice', 'sampling', 'edit then clear']) {
		it(`leaves a newer draft alone after a failed private send and a subsequent ${edit} edit`, async () => {
			const store = useChatStore();
			const pending = deferred<any>();
			fetchImpl = () => pending.promise;
			store.newDraft.text = 'sensitive';
			store.newDraft.temporary = true;
			store.newDraft.sampling = {system_prompt: 'only for the first turn'};
			const previous = store.newDraft.id;
			const creating = submitNewDraft(store);
			const next = store.newDraft;
			expect(next.id).not.toBe(previous);
			if (edit === 'text' || edit === 'edit then clear') editDraft(next, 'user-a', 'regular');
			if (edit === 'edit then clear') editDraft(next, 'user-a', '');
			if (edit === 'attachment') {
				startDraftUpload(next);
				next.images.push({id: 'new'});
			}
			if (edit === 'toggle twice') {
				store.toggleTemporary();
				store.toggleTemporary();
			}
			if (edit === 'sampling') await store.saveSampling({temperature: 0.5});
			const expected = JSON.stringify(next);
			pending.reject(new Error('late create error'));
			await creating;
			expect(JSON.stringify(store.newDraft)).toBe(expected);
			expect(store.pendingBranchContent).toBeNull();
		});
	}

	it('an older send cannot reclaim the composer after a newer send and retry', () => {
		const store = useChatStore();
		store.newDraft.text = 'one';
		const first = takeNewDraft(store, 'user-a');
		store.newDraft.text = 'two';
		const second = takeNewDraft(store, 'user-a');
		expect(first.restore()).toBe(false);
		expect(second.restore()).toBe(true);
		expect(second.restore()).toBe(false);
		const retry = takeNewDraft(store, 'user-a');
		expect(first.restore()).toBe(false);
		expect(retry.restore()).toBe(true);
		expect(store.newDraft.text).toBe('two');
	});

	it('allows silent recovery after create navigation commits', async () => {
		const store = useChatStore();
		const navigation = deferred<void>();
		const pushStarted = deferred<void>();
		const recovered = deferred<any>();
		router.push.mockImplementationOnce(async (to: string) => {
			pushStarted.resolve();
			await navigation.promise;
			route.path = to;
		});
		fetchImpl = (path, options) => {
			if (options?.method === 'POST') {
				return Promise.resolve({id: 'created', title: 'Created', sampling: {}, is_temporary: false});
			}
			return recovered.promise;
		};

		const creating = store.createChat(emptyDraft(), null, () => true);
		await pushStarted.promise;
		const recovery = creating.then(chat => {
			store.arenaRound = {id: 'stale-round'} as any;
			return store.fetchChat(chat!.id, {silent: true});
		});
		await new Promise(resolve => setTimeout(resolve, 0));
		navigation.resolve();
		recovered.resolve(makeResponse('created', 'recovered', 'model-created'));

		expect(await recovery).not.toBeNull();
		expect(route.path).toBe('/chats/created');
		expect(store.activeChat?.id).toBe('created');
		expect(store.messages[0]?.content).toBe('recovered');
		expect(store.arenaRound).toBeNull();
		expect(useModelStore().selectedModel?.model_id).toBe('model-created');
		expect(useModelStore().enabledTools).toEqual(['tool-recovered']);
	});
});

describe('session reset recovery', () => {
	it('does not apply a stale create rejection to the new account state', async () => {
		const store = useChatStore();
		const creation = deferred<any>();
		fetchImpl = () => creation.promise;
		store.newDraft.text = 'old draft';
		const pending = submitNewDraft(store);

		clearInflight();
		clearChatStoreCaches();
		store.$reset();
		store.activeChat = {id: 'current-account-chat'} as any;
		store.pendingBranchContent = 'current-account-draft';
		creation.reject(new Error('late failure'));

		await pending;
		expect(store.newDraft.text).toBe('');
		expect(store.activeChat?.id).toBe('current-account-chat');
		expect(store.pendingBranchContent).toBe('current-account-draft');
		expect(router.push).not.toHaveBeenCalled();
	});

	it('keeps draft settings available after a current create failure', async () => {
		const store = useChatStore();
		store.newDraft.temporary = true;
		store.newDraft.sampling = {temperature: 0.4};
		fetchImpl = async () => {
			throw new Error('create failed');
		};

		store.newDraft.text = 'retry';
		store.newDraft.images.push({id: 'photo'});
		store.newDraft.files.push({id: 'doc', filename: 'a.txt', token_count: 7});
		await submitNewDraft(store);
		expect(store.newDraft.text).toBe('retry');
		expect(store.newDraft.images[0]?.id).toBe('photo');
		expect(store.newDraft.files).toEqual([{id: 'doc', filename: 'a.txt', token_count: 7}]);
		expect(store.newDraft.temporary).toBe(true);
		expect(store.newDraft.sampling).toEqual({temperature: 0.4});
		expect(store.activeChat).toBeNull();
	});

	it('does not let a stale discard clear the new active chat', async () => {
		const store = useChatStore();
		const deletion = deferred<any>();
		fetchImpl = () => deletion.promise;
		store.activeChat = {id: 'a', sampling: {temperature: 0.2}} as any;
		const pending = store.discardIfEmpty('a');

		clearInflight();
		clearChatStoreCaches();
		store.$reset();
		store.activeChat = {id: 'b', sampling: {}} as any;
		deletion.resolve({});

		expect(await pending).toBe(false);
		expect(store.activeChat?.id).toBe('b');
	});

	it('still discards an empty chat after a real refusal', async () => {
		const store = useChatStore();
		fetchImpl = async () => ({});
		store.activeChat = {id: 'a', sampling: {temperature: 0.2}} as any;
		const model = useModelStore();
		model.selectedModel = makeModel('chosen');
		model.enabledTools = ['chosen-tool'];

		expect(await store.discardIfEmpty('a')).toBe(true);
		expect(store.activeChat).toBeNull();
		expect(store.newDraft.sampling).toEqual({});
		expect(model.selectedModel?.model_id).toBe('chosen');
		expect(model.enabledTools).toEqual(['chosen-tool']);
	});
});

describe('expired chat draft recovery', () => {
	for (const destination of ['new chat', 'another session', 'another chat']) {
		it(`checks the destination after leaving an expired chat for ${destination}`, async () => {
			const {useChatStream} = await import('../composables/useChatStream');
			const store = useChatStore();
			const original = globalThis.fetch;
			const runtime = (globalThis as any).useRuntimeConfig;
			(globalThis as any).useRuntimeConfig = () => ({public: {}});
			globalThis.fetch = (async () => new Response('data: {"type":"error","code":"chat_not_found","message":"expired"}\n\n')) as typeof fetch;
			route.path = '/chats/a';
			store.activeChat = {...makeResponse('a').chat, is_temporary: true};
			const parts = [{type: 'file', attachment_id: 'private', filename: 'private.txt'}];
			router.replace.mockImplementationOnce(async () => {
				route.path = destination === 'another chat' ? '/chats/b' : '/';
				if (destination === 'another session') clearInflight();
			});
			try {
				await useChatStream().sendAndStream('a', 'private', parts);
				expect(router.replace).toHaveBeenCalledWith('/');
				expect(store.newDraft.temporary).toBe(destination === 'new chat');
				expect(store.newDraft.text).toBe(destination === 'new chat' ? 'private' : '');
				expect(store.newDraft.files.map(file => file.id)).toEqual(destination === 'new chat' ? ['private'] : []);
			} finally {
				globalThis.fetch = original;
				(globalThis as any).useRuntimeConfig = runtime;
			}
		});
	}
});

describe('session scoped requests', () => {
	it('discards queued discoveries and allows the next account to save independently', async () => {
		const {createDiscoveryQueue} = await import('./easterEggs');
		const first = deferred<boolean>();
		const batches: string[][] = [];
		const discover = createDiscoveryQueue(() => true, batch => {
			batches.push(batch);
			return batches.length === 1 ? first.promise : Promise.resolve(true);
		});
		const old = discover('nano');
		await discover('flash');
		clearInflight();
		await discover('nano');
		first.resolve(false);
		await old;
		expect(batches).toEqual([['nano'], ['nano']]);
		await discover('flash');
		expect(batches.at(-1)).toEqual(['flash']);
	});

	it('retries a failed MCP load and reuses the successful list', async () => {
		const {usePreferencesStore} = await import('../stores/preferencesStore');
		const preferences = usePreferencesStore();
		const globals = globalThis as any;
		const original = globals.userTools;
		globals.userTools = async () => [];
		let loads = 0;
		fetchImpl = async () => {
			if (++loads === 1) throw new Error('unavailable');
			return [{id: 'server'}];
		};
		try {
			await preferences.ensureTools();
			expect(preferences.toolsLoaded).toBe(false);
			await preferences.ensureTools();
			await preferences.ensureTools();
			expect(loads).toBe(2);
			expect(preferences.userMcpServers[0]?.id).toBe('server');
		} finally {
			globals.userTools = original;
		}
	});

	it('shares empty provider results and invalidates before the model refresh finishes', async () => {
		const models = useModelStore();
		const globals = globalThis as any;
		const original = globals.modelProviderOptions;
		const old = deferred<any>();
		let loads = 0;
		globals.modelProviderOptions = () => ++loads === 1 ? old.promise : Promise.resolve({options: []});
		try {
			const first = models.providerOptionsFor('default');
			models.invalidateModels();
			await Promise.all([models.providerOptionsFor('default'), models.loadProviderOptions()]);
			old.resolve({options: [{provider_slug: 'old'}]});
			expect(await first).toBeUndefined();
			expect((await models.providerOptionsFor('default'))?.options).toEqual([]);
			expect(loads).toBe(2);
		} finally {
			globals.modelProviderOptions = original;
		}
	});

	it('leaves the next account’s guard and billing flags alone after a late failure', async () => {
		const {useGuardStore} = await import('../stores/guardStore');
		const {useProviderBillingStore} = await import('../stores/providerBillingStore');
		const guard = useGuardStore();
		const billing = useProviderBillingStore();
		const failure = deferred<any>();
		fetchImpl = () => failure.promise;
		const old = Promise.allSettled([guard.ensureRules(), billing.fetchBillingOverviews()]);
		clearInflight();
		guard.$reset();
		billing.$reset();
		billing.listLoading = true;
		failure.reject(new Error('previous account'));
		await old;
		expect(guard.stale).toBe(false);
		expect(billing.listLoading).toBe(true);
	});
});
