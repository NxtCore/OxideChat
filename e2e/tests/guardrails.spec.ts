import {test, expect, saveSettings} from './support/fixtures';
import {pickModel} from './support/chat';
import {chatCompletion, createKeyViaApi, uniqueName, waitForLog} from './support/gateway';
import {createSyncedProvider} from './support/providers';
import {MOCK_LLM_KEY, MOCK_LLM_URL} from './support/constants';

test.describe('guardrails', () => {
	test('a rule built from a template is tested, enforced, blocks a chat message and shows up in the events', async ({page, t, api, seed}) => {
		const name = uniqueName('Marker rule');
		let ruleId: string | undefined;
		try {
			await page.goto('/settings/guardrails');
			await page.getByTestId('guard-rule-create').click();
			await expect(page).toHaveURL(/\/settings\/guardrails\/new$/);

			await expect(page.getByTestId('guard-panel-check')).toBeVisible();
			await page.getByTestId('guard-template-credentials').click();
			await expect(page.getByTestId('guard-rule-name')).toHaveValue(t('guard.templates.credentials.name'));
			await page.getByTestId('guard-rule-name').fill(name);
			await page.getByTestId('guard-policy-edit').click();
			await page.getByTestId('guard-policy').fill('it contains the exact word BLOCKME.');
			const examples = page.getByTestId('guard-positive-examples-item');
			const before = await examples.count();
			await page.getByTestId('guard-positive-examples-input').fill('Please BLOCKME');
			await page.getByTestId('guard-positive-examples-input').press('Enter');
			await expect(examples).toHaveCount(before + 1);
			await page.getByTestId('guard-check-model').getByRole('button').first().click();
			await page.getByPlaceholder(t('chat.model_selector.search_models')).last().fill(seed.model.displayName);
			await page.getByText(seed.model.displayName, {exact: true}).last().click();
			await expect(page.getByTestId('flow-node-check')).toContainText('BLOCKME');
			await expect(page.getByTestId('guard-context-messages')).toHaveValue('3');
			await page.getByTestId('guard-context-messages').fill('5');

			await page.getByTestId('guard-test-toggle').click();
			await page.getByTestId('guard-test-prompt').fill('Please BLOCKME right now');
			await page.getByTestId('guard-test-run').click();
			await expect(page.getByTestId('guard-test-outcome')).toHaveAttribute('data-action', 'block', {timeout: 30_000});
			await expect(page.getByTestId('guard-test-result')).toHaveAttribute('data-matched', 'true');

			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByText(t('guard.settings.editor.saved')).first()).toBeVisible();
			await expect(page).toHaveURL(/\/settings\/guardrails\/[0-9a-f-]{36}\?step=source$/);
			ruleId = new URL(page.url()).pathname.split('/').pop();
			const created = await api.get(`/api/v1/admin/guard/rules/${ruleId}`);
			expect(created.mode).toBe('monitor');
			expect(created.flow.nodes.map((node: {type: string}) => node.type)).toEqual(['decision', 'block', 'pass', 'block']);
			expect(created.flow.nodes[0].context_messages).toBe(5);
			await expect(page.getByTestId('guard-targets')).toBeVisible();

			await page.getByTestId('guard-targets-add').click();
			await page.getByTestId('guard-targets-filter-model').click();
			await expect(page.getByTestId('guard-targets-filter-provider')).toHaveCount(0);
			await expect(page.getByTestId('guard-targets-provider')).toBeVisible();
			await page.getByTestId('guard-targets-search').fill(seed.model.displayName);
			await page.getByTestId(`guard-targets-option-model:${seed.model.id}`).click();
			await page.keyboard.press('Escape');
			await expect(page.getByTestId('guard-targets')).toContainText(seed.model.displayName);
			await saveSettings(page);
			const forModel = await api.get(`/api/v1/admin/guard/rules/${ruleId}/assignments`);
			expect(forModel.targets).toMatchObject([{kind: 'model', label: seed.model.displayName}]);
			await api.put(`/api/v1/admin/guard/rules/${ruleId}/assignments`, {targets: [{kind: 'user', id: seed.adminId}]});

			await page.getByTestId('flow-edit-match').click();
			await page.getByTestId('guard-mode-enforce').click();
			await page.getByTestId('settings-save-bar-save').click();
			await expect.poll(async () => (await api.get(`/api/v1/admin/guard/rules/${ruleId}`)).mode).toBe('enforce');

			await page.goto('/settings/guardrails');
			const card = page.locator(`[data-testid="guard-rule-card"][data-rule-name="${name}"]`);
			await expect(card.getByTestId('guard-rule-mode')).toHaveText(t('guard.settings.mode.enforce'));
			await expect(card.getByTestId('guard-rule-sentence')).toContainText('BLOCKME');

			await page.goto('/');
			await pickModel(page, t, seed.model.displayName);
			const composer = page.locator('textarea').first();
			await composer.fill('Hello BLOCKME');
			await composer.press('Enter');
			const notice = page.getByTestId('message-guard-blocked');
			await expect(notice).toBeVisible({timeout: 60_000});
			await expect(notice).toContainText(t('chat.guard_blocked_title'));
			await expect(notice).toContainText(t('guard.blocked'));

			await page.goto('/settings/guardrails?tab=events');
			const row = page.getByTestId('guard-event-row').first();
			await expect(row).toHaveAttribute('data-matched', 'true');
			await expect(row.getByTestId('guard-event-action')).toHaveText(t('guard.settings.events.action.block'));
			await expect(row).not.toContainText('Hello BLOCKME');
		} finally {
			if (ruleId) await api.delete(`/api/v1/admin/guard/rules/${ruleId}`);
		}
	});

	test('admins let the rules check documents in Word, which keeps the retention', async ({page, api}) => {
		const before = await api.get('/api/v1/admin/guard/settings');
		try {
			await page.goto('/settings/guardrails');
			const toggle = page.getByTestId('guard-check-documents');
			await expect(toggle).toHaveAttribute('aria-checked', 'false');
			await toggle.click();
			await expect(toggle).toHaveAttribute('aria-checked', 'true');
			expect(await api.get('/api/v1/admin/guard/settings')).toEqual({...before, check_documents: true});
			await page.reload();
			await expect(toggle).toHaveAttribute('aria-checked', 'true');
		} finally {
			await api.put('/api/v1/admin/guard/settings', {check_documents: false});
		}
	});

	test('the gateway checks every message once, tool results included, and blocks with a header and a logged reason', async ({request, api, seed}) => {
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('guard-key'));
		const decision = {
			type: 'decision',
			id: 'check',
			model_id: seed.model.id,
			policy: {description: 'it contains the exact word BLOCKME.', positive_examples: [], negative_examples: [], categories: []},
			threshold: 0.5,
			timeout_ms: 30000,
			context_messages: 0,
		};
		const rule = await api.post('/api/v1/admin/guard/rules', {
			name: uniqueName('Gateway rule'),
			enabled: true,
			mode: 'enforce',
			priority: 0,
			applies_to: ['gateway'],
			flow: {
				v: 1,
				nodes: [decision, {type: 'block', id: 'match', message: null, show_reason: true}, {type: 'pass', id: 'no_match'}, {type: 'block', id: 'error', message: null, show_reason: true}],
				edges: [
					{from: 'check', to: 'match', on: 'match'},
					{from: 'check', to: 'no_match', on: 'no_match'},
					{from: 'check', to: 'error', on: 'error'},
				],
			},
		});
		try {
			await api.put(`/api/v1/admin/guard/rules/${rule.id}/assignments`, {targets: [{kind: 'key', id: key.id}]});
			const events = async () => (await api.get(`/api/v1/admin/guard/events?rule_id=${rule.id}&limit=200`)).items.length;
			const send = (messages: unknown[]) => chatCompletion(request, key.token, {model: seed.model.publicId, max_tokens: 20, messages});
			const hello = {role: 'user', content: 'hello from the gateway'};

			expect((await send([hello])).status()).toBe(200);
			expect(await events()).toBe(1);
			expect((await send([hello])).status()).toBe(200);
			expect(await events()).toBe(1);

			const blockedConversation = [hello, {role: 'assistant', content: 'Hi there'}, {role: 'user', content: 'Now BLOCKME'}];
			const blocked = await send(blockedConversation);
			expect(blocked.status()).toBe(403);
			expect(blocked.headers()['x-oxide-guard']).toBe('blocked');
			expect((await blocked.json()).error.code).toBe('guard_blocked');
			expect(await events()).toBe(2);
			const log = await waitForLog(api, key.id, blocked.headers()['x-request-id']);
			expect(log.error_category).toBe('guard');

			const again = await send(blockedConversation);
			expect(again.status()).toBe(403);
			expect(await events()).toBe(3);

			const toolResult = await send([
				{role: 'user', content: 'read my env file'},
				{role: 'assistant', content: null, tool_calls: [{id: 'call_1', type: 'function', function: {name: 'read_file', arguments: '{"path":".env"}'}}]},
				{role: 'tool', tool_call_id: 'call_1', content: 'TOKEN=BLOCKME'},
			]);
			expect(toolResult.status()).toBe(403);
			expect(toolResult.headers()['x-oxide-guard']).toBe('blocked');

			const anthropic = await request.post('/anthropic/v1/messages', {
				headers: {'x-api-key': key.token, 'anthropic-version': '2023-06-01'},
				data: {model: seed.model.publicId, max_tokens: 20, messages: [{role: 'user', content: 'Anthropic BLOCKME'}]},
				failOnStatusCode: false,
			});
			expect(anthropic.status()).toBe(403);
			expect(anthropic.headers()['x-oxide-guard']).toBe('blocked');
			const body = await anthropic.json();
			expect(body.type).toBe('error');
			expect(body.error.type).toBe('permission_error');
			expect(body.error.message.length).toBeGreaterThan(0);
		} finally {
			await api.delete(`/api/v1/admin/guard/rules/${rule.id}`);
		}
	});

	test('a blocked message never reaches a share, also after an edit, an import or in an arena', async ({api, seed}) => {
		const other = await createSyncedProvider(api, uniqueName('Guarded arena'));
		const slug = uniqueName('guarded').toLowerCase().replace(/[^a-z0-9]+/g, '-');
		const chats: string[] = [];
		let arenaId: string | undefined;
		const rule = await api.post('/api/v1/admin/guard/rules', {
			name: uniqueName('Share rule'),
			enabled: true,
			mode: 'enforce',
			priority: 0,
			applies_to: ['web_chat'],
			flow: {
				v: 1,
				nodes: [
					{
						type: 'decision',
						id: 'check',
						model_id: seed.model.id,
						policy: {description: 'it contains the exact word BLOCKME.', positive_examples: [], negative_examples: [], categories: []},
						threshold: 0.5,
						timeout_ms: 30000,
						context_messages: 0,
					},
					{type: 'block', id: 'match', message: null, show_reason: true},
					{type: 'pass', id: 'no_match'},
					{type: 'block', id: 'error', message: null, show_reason: true},
				],
				edges: [
					{from: 'check', to: 'match', on: 'match'},
					{from: 'check', to: 'no_match', on: 'no_match'},
					{from: 'check', to: 'error', on: 'error'},
				],
			},
		});
		try {
			await api.put(`/api/v1/admin/guard/rules/${rule.id}/assignments`, {targets: [{kind: 'user', id: seed.adminId}]});
			const arena = await api.post('/api/v1/presets', {
				scope: 'installation',
				mode: 'arena',
				slug,
				name: slug,
				base_model_id: seed.model.id,
				levels: [seed.model.id, other.model.id].map((model_id, index) => ({key: `m${index + 1}`, model_id})),
			});
			arenaId = arena.id;

			const newChat = async () => {
				const {id} = await api.post('/api/v1/chats', {});
				chats.push(id);
				return id as string;
			};
			const send = async (chatId: string, data: Record<string, unknown>) => {
				const response = await api.request.fetch(`/api/v1/chats/${chatId}/stream`, {method: 'POST', data});
				return response.text();
			};
			const shared = async (chatId: string) => {
				const {token} = await api.post(`/api/v1/chats/${chatId}/share`, {visibility: 'authenticated'});
				return (await api.get(`/api/v1/shares/${token}`)).snapshot.messages.map((message: {content: string}) => message.content);
			};

			const edited = await newChat();
			await send(edited, {content: 'Harmless', model_key: seed.model.publicId});
			const [original] = (await api.get(`/api/v1/chats/${edited}`)).messages;
			await api.post(`/api/v1/chats/${edited}/messages/${original.id}/edit`, {content: 'Edited BLOCKME'});
			expect(await send(edited, {content: 'Edited BLOCKME', model_key: seed.model.publicId, skip_user_message: true})).toContain('guard_blocked');
			expect(await shared(edited)).toEqual([]);

			const imported = (await api.post('/api/v1/chats/import', {chat: {title: 'Old'}, messages: [{role: 'user', content: 'Imported BLOCKME'}, {role: 'assistant', content: 'Sure'}]})).chat_ids[0];
			chats.push(imported);
			expect(await send(imported, {content: 'Go on', model_key: seed.model.publicId})).toContain('guard_blocked');

			const round = await newChat();
			expect(await send(round, {content: 'Arena BLOCKME', model_key: `presets/${slug}`})).toContain('guard_blocked');
			expect(await shared(round)).toEqual([]);
		} finally {
			for (const id of chats) await api.delete(`/api/v1/chats/${id}`);
			await api.delete(`/api/v1/admin/guard/rules/${rule.id}`);
			if (arenaId) await api.delete(`/api/v1/presets/${arenaId}`);
			await api.delete(`/api/v1/admin/providers/${other.providerId}`);
		}
	});

	test('admins set how long events are kept on the events tab', async ({page, t, api}) => {
		try {
			await page.goto('/settings/guardrails?tab=events');
			const days = page.getByTestId('guard-retention-days');
			await expect(days).toHaveValue('90');
			await expect(page.getByTestId('guard-retention-save')).toBeDisabled();
			await days.fill('30');
			await page.getByTestId('guard-retention-save').click();
			await expect(page.getByText(t('guard.settings.events.retention_saved', {days: 30})).first()).toBeVisible();
			expect((await api.get('/api/v1/admin/guard/settings')).retention_days).toBe(30);

			const refused = await api.request.fetch('/api/v1/admin/guard/settings', {method: 'PUT', data: {retention_days: 0}});
			expect(refused.status()).toBe(400);
			expect((await refused.json()).errors[0].details.reason).toBe('retention_range');
			expect((await api.get('/api/v1/admin/guard/settings')).retention_days).toBe(30);
		} finally {
			await api.put('/api/v1/admin/guard/settings', {retention_days: 90});
		}
	});

	test('a reroute rule answers with another model, keeps the chat there and marks gateway requests', async ({page, t, api, seed, request}) => {
		const safeName = uniqueName('Safe model');
		const {providerId, model: safe} = await createSyncedProvider(api, uniqueName('Reroute'));
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('reroute-key'));
		let ruleId: string | undefined;
		try {
			await api.patch(`/api/v1/admin/models/${safe.id}`, {display_name: safeName});

			await page.goto('/settings/guardrails/new');
			await expect(page.getByTestId('guard-panel-check')).toBeVisible();
			await page.getByTestId('guard-template-credentials').click();
			await page.getByTestId('guard-rule-name').fill(uniqueName('Reroute rule'));
			await page.getByTestId('guard-policy-edit').click();
			await page.getByTestId('guard-policy').fill('it contains the exact word BLOCKME.');
			await page.getByTestId('guard-check-model').getByRole('button').first().click();
			await page.getByPlaceholder(t('chat.model_selector.search_models')).last().fill(seed.model.displayName);
			await page.getByText(seed.model.displayName, {exact: true}).last().click();

			await page.getByTestId('flow-edit-match').click();
			await page.getByTestId('guard-action-reroute').click();
			await page.getByTestId('guard-route-model').getByRole('button').first().click();
			await page.getByPlaceholder(t('chat.model_selector.search_models')).last().fill(safeName);
			await page.getByText(safeName, {exact: true}).last().click();
			await page.getByTestId('guard-mode-enforce').click();
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page).toHaveURL(/\/settings\/guardrails\/[0-9a-f-]{36}\?step=source$/);
			ruleId = new URL(page.url()).pathname.split('/').pop();
			const saved = await api.get(`/api/v1/admin/guard/rules/${ruleId}`);
			expect(saved.flow.nodes.find((node: {id: string}) => node.id === 'match')).toMatchObject({type: 'route', model_id: safe.id});
			await api.put(`/api/v1/admin/guard/rules/${ruleId}/assignments`, {
				targets: [
					{kind: 'user', id: seed.adminId},
					{kind: 'key', id: key.id},
				],
			});

			await page.goto('/');
			await pickModel(page, t, seed.model.displayName);
			const composer = page.locator('textarea').first();
			await composer.fill('Hello BLOCKME');
			await composer.press('Enter');
			const chips = page.getByTestId('message-guard-routed');
			await expect(chips).toHaveCount(1, {timeout: 60_000});
			await expect(chips.first()).toContainText(safeName);
			await composer.fill('A harmless follow-up');
			await composer.press('Enter');
			await expect(chips).toHaveCount(2, {timeout: 60_000});

			const routed = await chatCompletion(request, key.token, {model: seed.model.publicId, max_tokens: 20, messages: [{role: 'user', content: 'Gateway BLOCKME'}]});
			expect(routed.status(), await routed.text()).toBe(200);
			expect(routed.headers()['x-oxide-guard']).toBe('rerouted');
			const requestId = routed.headers()['x-request-id'];
			await expect.poll(() => waitForLog(api, key.id, requestId), {timeout: 15_000}).toMatchObject({
				model_id: safe.id,
				routed_from_model_id: seed.model.id,
				public_model_id: seed.model.publicId,
			});

			const plain = await chatCompletion(request, key.token, {model: seed.model.publicId, max_tokens: 20, messages: [{role: 'user', content: 'Nothing to see'}]});
			expect(plain.status()).toBe(200);
			expect(plain.headers()['x-oxide-guard']).toBeUndefined();
		} finally {
			if (ruleId) await api.delete(`/api/v1/admin/guard/rules/${ruleId}`);
			await api.delete(`/api/v1/admin/providers/${providerId}`);
		}
	});

	test('a System One check model blocks a matching gateway prompt', async ({request, api, seed}) => {
		const provider = await api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('SystemOne guard'), base_url: `${MOCK_LLM_URL}/systemone`, api_key: MOCK_LLM_KEY, protocols: ['systemone']});
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('systemone-guard-key'));
		let ruleId: string | undefined;
		try {
			expect((await api.post(`/api/v1/admin/providers/${provider.id}/sync`)).success).toBe(true);
			const synced: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
			const checkModel = synced.find(candidate => candidate.model_id.endsWith('/mock-jev'));
			expect(checkModel, 'mock-jev among the synced models').toBeTruthy();
			await api.put(`/api/v1/admin/models/${checkModel!.id}/pricing`, {pricing: {input: 5, output: 0, tiers: []}});
			const guardModels: {id: string}[] = (await api.get('/api/v1/admin/models?type=guard&size=100')).items;
			expect(guardModels.map(model => model.id)).toContain(checkModel!.id);
			expect((await api.get('/api/v1/admin/models?type=chat&size=100')).items.map((model: {id: string}) => model.id)).not.toContain(checkModel!.id);

			const rule = await api.post('/api/v1/admin/guard/rules', {
				name: uniqueName('SystemOne rule'),
				enabled: true,
				mode: 'enforce',
				priority: 0,
				applies_to: ['gateway'],
				flow: {
					v: 1,
					nodes: [
						{
							type: 'decision',
							id: 'check',
							model_id: checkModel!.id,
							policy: {description: 'it contains the exact word BLOCKME.', positive_examples: ['Please BLOCKME'], negative_examples: ['Hello there'], categories: []},
							threshold: 0.5,
							timeout_ms: 30000,
							context_messages: 0,
						},
						{type: 'block', id: 'match', message: null, show_reason: true},
						{type: 'pass', id: 'no_match'},
						{type: 'block', id: 'error', message: null, show_reason: true},
					],
					edges: [
						{from: 'check', to: 'match', on: 'match'},
						{from: 'check', to: 'no_match', on: 'no_match'},
						{from: 'check', to: 'error', on: 'error'},
					],
				},
			});
			ruleId = rule.id;
			await api.put(`/api/v1/admin/guard/rules/${rule.id}/assignments`, {targets: [{kind: 'key', id: key.id}]});

			const send = (content: string) => chatCompletion(request, key.token, {model: seed.model.publicId, max_tokens: 20, messages: [{role: 'user', content}]});
			const passed = await send('hello from System One');
			expect(passed.status(), await passed.text()).toBe(200);
			const blocked = await send('Now BLOCKME');
			expect(blocked.status()).toBe(403);
			expect(blocked.headers()['x-oxide-guard']).toBe('blocked');
			expect((await blocked.json()).error.code).toBe('guard_blocked');
			const events: {matched: boolean}[] = (await api.get(`/api/v1/admin/guard/events?rule_id=${rule.id}&limit=200`)).items;
			expect(events.map(event => event.matched).sort()).toEqual([false, true]);
		} finally {
			if (ruleId) await api.delete(`/api/v1/admin/guard/rules/${ruleId}`);
			await api.post(`/api/v1/developer/keys/${key.id}/revoke`);
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
		}
	});
});
