import type {APIRequestContext} from '@playwright/test';
import {test, expect} from './support/fixtures';
import {createKeyViaApi, uniqueName, waitForLog} from './support/gateway';
import {MEDIA_USAGE, MOCK_LLM_KEY, MOCK_LLM_URL} from './support/constants';
import {openProviderPage} from './support/providers';

const PRICES = {
	'mock-embed': {input: 10, output: 0},
	'mock-rerank': {input: 0, output: 0, per_search: 0.002},
	'mock-decide': {input: 5, output: 0},
	'mock-image': {input: 5, output: 40, per_request: 0.01},
	'mock-whisper': {input: 0, output: 0, per_audio_second: 0.0001},
	'mock-tts': {input: 0, output: 0, per_character: 0.000015},
	'mock-ocr': {input: 0, output: 0, per_page: 0.001},
	'mock-code': {input: 2, output: 6},
	'mock-moderation': {input: 0, output: 0},
} as const;

type MediaModel = keyof typeof PRICES;

const SPEECH_INPUT = 'Hello from the e2e suite';
const IMAGE_COST = (MEDIA_USAGE.imageInput * 5 + MEDIA_USAGE.imageOutput * 40) / 1e6 + 0.01;
const COMPLETION_COST = (MEDIA_USAGE.completionInput * 2 + MEDIA_USAGE.completionOutput * 6) / 1e6;
const TRANSCRIPT_COST = MEDIA_USAGE.transcriptSeconds * 0.0001;

function file(name: string, mimeType: string, size: number) {
	return {name, mimeType, buffer: Buffer.alloc(size, 7)};
}

test.describe('gateway: video jobs', () => {
	test('a video is billed per second once its job completed, and a failed one is free', async ({page, t, api, seed}) => {
		const provider = await api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('Video'), base_url: `${MOCK_LLM_URL}/video`, api_key: MOCK_LLM_KEY, protocols: ['videos']});
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('video-key'));
		try {
			expect((await api.post(`/api/v1/admin/providers/${provider.id}/sync`)).success).toBe(true);
			const [model] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
			await api.put(`/api/v1/admin/models/${model.id}/pricing`, {pricing: {input: 0, output: 0, per_video_second: 0.4, tiers: []}});
			const headers = {authorization: `Bearer ${key.token}`};
			const call = (method: string, path: string, options: Record<string, unknown> = {}) => page.request.fetch(`/openai/v1${path}`, {method, headers, failOnStatusCode: false, ...options});

			const created = await call('POST', '/videos', {multipart: {model: model.model_id, prompt: 'a rusty gear turning', seconds: '6', input_reference: file('gear.png', 'image/png', 2048)}});
			expect(created.status(), await created.text()).toBe(200);
			const {id, status} = await created.json();
			expect(status).toBe('queued');
			const log = await waitForLog(api, key.id, created.headers()['x-request-id']);
			expect([log.request_type, log.status]).toEqual(['gateway.videos', 'success']);
			expect(Number(log.cost_total)).toBeCloseTo(6 * 0.4, 9);
			expect((await (await call('GET', `/videos/${id}`)).json()).status).toBe('completed');
			const content = await call('GET', `/videos/${id}/content`);
			expect(content.headers()['content-type']).toBe('video/mp4');
			expect((await content.body()).toString()).toBe('mock video');
			expect((await call('DELETE', `/videos/${id}`)).status()).toBe(200);
			expect((await call('GET', `/videos/${id}`)).status()).toBe(404);

			const failing = await call('POST', '/videos', {data: {model: model.model_id, prompt: 'FAIL please', seconds: 4}});
			expect(failing.status(), await failing.text()).toBe(200);
			const failure = await waitForLog(api, key.id, failing.headers()['x-request-id']);
			expect([failure.status, failure.error_category, Number(failure.cost_total)]).toEqual(['error', 'upstream', 0]);

			await page.goto('/developer/endpoints');
			await expect(page.getByTestId('gateway-route-videos')).toContainText(t('developer.model_type.video'));
		} finally {
			await api.post(`/api/v1/developer/keys/${key.id}/revoke`);
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
		}
	});
});

test.describe('OpenAI gateway: non-chat models', () => {
	test('every non-chat route is admitted, billed and logged like chat', async ({page, t, api, seed}) => {
		const provider = await api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('Media'), base_url: `${MOCK_LLM_URL}/media`, api_key: MOCK_LLM_KEY, protocols: ['decisions', 'embeddings', 'rerank', 'ocr', 'completions', 'fim', 'moderations', 'chat_moderations', 'images', 'image_edits', 'transcriptions', 'translations', 'speech']});
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('media-key'));
		try {
			const sync = await api.post(`/api/v1/admin/providers/${provider.id}/sync`);
			expect(sync.success, JSON.stringify(sync)).toBe(true);
			const synced: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
			const ids = {} as Record<MediaModel, string>;
			for (const [native, price] of Object.entries(PRICES) as [MediaModel, (typeof PRICES)[MediaModel]][]) {
				const model = synced.find(candidate => candidate.model_id.endsWith(`/${native}`));
				expect(model, `${native} among the synced models`).toBeTruthy();
				await api.put(`/api/v1/admin/models/${model!.id}/pricing`, {pricing: {...price, tiers: []}});
				ids[native] = model!.model_id;
				if (native === 'mock-embed') await api.patch(`/api/v1/admin/models/${model!.id}`, {output_modalities: ['EMBEDDINGS']});
				if (native === 'mock-moderation') await api.patch(`/api/v1/admin/models/${model!.id}`, {capabilities: ['MODERATION']});
				if (native === 'mock-image') await api.patch(`/api/v1/admin/models/${model!.id}`, {output_modalities: ['IMAGE']});
			}

			const auth = {authorization: `Bearer ${key.token}`};
			const listed = await page.request.get('/openai/v1/models', {headers: auth});
			expect((await listed.json()).data.map((model: {id: string}) => model.id)).toEqual(expect.arrayContaining(Object.values(ids)));
			const badType = await page.request.get('/openai/v1/models?type=hologram', {headers: auth});
			expect(badType.status()).toBe(400);
			expect((await badType.json()).error.code).toBe('invalid_type');

			const call = (request: APIRequestContext, path: string, options: {data?: unknown; multipart?: Record<string, unknown>}) =>
				request.post(`/openai/v1${path}`, {headers: auth, failOnStatusCode: false, ...options} as Parameters<APIRequestContext['post']>[1]);
			const cases: {path: string; type: string; send: () => ReturnType<typeof call>; cost: number; check?: (response: any) => Promise<void>}[] = [
				{
					path: '/embeddings',
					type: 'gateway.embeddings',
					send: () => call(page.request, '/embeddings', {data: {model: ids['mock-embed'], input: ['first', 'second']}}),
					cost: (MEDIA_USAGE.embeddingTokens * 10) / 1e6,
					check: async response => expect((await response.json()).data).toHaveLength(2),
				},
				{
					path: '/rerank',
					type: 'gateway.rerank',
					send: () => call(page.request, '/rerank', {data: {model: ids['mock-rerank'], query: 'oxide', documents: ['iron', 'rust']}}),
					cost: MEDIA_USAGE.searchUnits * 0.002,
					check: async response => expect((await response.json()).results).toHaveLength(2),
				},
				{
					path: '/ocr',
					type: 'gateway.ocr',
					send: () => call(page.request, '/ocr', {data: {model: ids['mock-ocr'], document: {type: 'document_url', document_url: `data:application/pdf;base64,${Buffer.alloc(7 * 1024 * 1024, 7).toString('base64')}`}}}),
					cost: MEDIA_USAGE.ocrPages * 0.001,
					check: async response => expect((await response.json()).pages).toHaveLength(MEDIA_USAGE.ocrPages),
				},
				{
					path: '/completions',
					type: 'gateway.completions',
					send: () => call(page.request, '/completions', {data: {model: ids['mock-code'], prompt: 'def add(', suffix: 'return a + b', stream: true}}),
					cost: COMPLETION_COST,
					check: async response => {
						const body = await response.text();
						expect(body).toContain('return a + b');
						expect(body).not.toContain('completion_tokens');
					},
				},
				{
					path: '/fim/completions',
					type: 'gateway.fim',
					send: () => call(page.request, '/fim/completions', {data: {model: ids['mock-code'], prompt: 'def add(', suffix: 'return a + b'}}),
					cost: COMPLETION_COST,
					check: async response => expect((await response.json()).choices[0].message.content).toContain('return a + b'),
				},
				{
					path: '/moderations',
					type: 'gateway.moderations',
					send: () => call(page.request, '/moderations', {data: {model: ids['mock-moderation'], input: ['hello', 'BLOCKME']}}),
					cost: 0,
					check: async response => expect((await response.json()).results.map((result: {flagged: boolean}) => result.flagged)).toEqual([false, true]),
				},
				{
					path: '/chat/moderations',
					type: 'gateway.chat_moderations',
					send: () => call(page.request, '/chat/moderations', {data: {model: ids['mock-moderation'], input: [{role: 'user', content: 'BLOCKME'}]}}),
					cost: 0,
					check: async response => expect((await response.json()).results[0].flagged).toBe(true),
				},
				{
					path: '/decisions',
					type: 'gateway.decisions',
					send: () => call(page.request, '/decisions', {data: {model: ids['mock-decide'], input: 'Is rust a metal oxide?', questions: [{type: 'predicate', instructions: 'Answer yes or no.'}]}}),
					cost: (MEDIA_USAGE.decisionTokens * 5) / 1e6,
				},
				{
					path: '/images/generations',
					type: 'gateway.image_generations',
					send: () => call(page.request, '/images/generations', {data: {model: ids['mock-image'], prompt: 'a rusty gear'}}),
					cost: IMAGE_COST,
					check: async response => expect((await response.json()).data[0].b64_json).toBeTruthy(),
				},
				{
					path: '/images/edits',
					type: 'gateway.image_edits',
					send: () => call(page.request, '/images/edits', {multipart: {model: ids['mock-image'], prompt: 'polish it', image: file('gear.png', 'image/png', 2048)}}),
					cost: IMAGE_COST,
				},
				{
					path: '/audio/transcriptions',
					type: 'gateway.transcriptions',
					send: () => call(page.request, '/audio/transcriptions', {multipart: {model: ids['mock-whisper'], file: file('speech.mp3', 'audio/mpeg', 3 * 1024 * 1024)}}),
					cost: TRANSCRIPT_COST,
					check: async response => expect((await response.json()).text).toBe('mock transcript'),
				},
				{
					path: '/audio/translations',
					type: 'gateway.translations',
					send: () => call(page.request, '/audio/translations', {multipart: {model: ids['mock-whisper'], file: file('speech.mp3', 'audio/mpeg', 4096)}}),
					cost: TRANSCRIPT_COST,
				},
				{
					path: '/audio/speech',
					type: 'gateway.speech',
					send: () => call(page.request, '/audio/speech', {data: {model: ids['mock-tts'], input: SPEECH_INPUT, voice: 'alloy'}}),
					cost: SPEECH_INPUT.length * 0.000015,
					check: async response => {
						expect(response.headers()['content-type']).toBe('audio/mpeg');
						expect((await response.body()).toString()).toContain(SPEECH_INPUT);
					},
				},
			];

			for (const route of cases) {
				const response = await route.send();
				expect(response.status(), `${route.path}: ${await response.text()}`).toBe(200);
				await route.check?.(response);
				const log = await waitForLog(api, key.id, response.headers()['x-request-id']);
				expect(log.request_type, route.path).toBe(route.type);
				expect(log.status, route.path).toBe('success');
				expect(Number(log.cost_total), route.path).toBeCloseTo(route.cost, 9);
			}

			await page.goto('/developer/endpoints');
			await expect(page.getByTestId('gateway-route-embeddings')).toContainText(t('developer.model_type.embedding'));
			await expect(page.getByTestId('gateway-route-audio-speech')).toContainText(t('developer.model_type.speech'));
			await expect(page.getByTestId('gateway-route-ocr')).toContainText(t('developer.model_type.ocr'));
			await expect(page.getByTestId('gateway-route-moderations')).toContainText(t('developer.model_type.moderation'));
			await expect(page.getByTestId('gateway-route-fim-completions')).toContainText(t('developer.model_type.chat'));

			await page.goto('/developer/models');
			const tryLink = (id: string) => page.getByTestId(`model-row-${id}`).getByRole('link', {name: t('developer.models.try')});
			await expect(page.getByTestId(`model-type-${ids['mock-embed']}`)).toHaveText(t('developer.model_type.embedding'));
			await expect(page.getByTestId(`model-type-${seed.model.publicId}`)).toHaveText(t('developer.model_type.chat'));
			await expect(tryLink(seed.model.publicId)).toHaveCount(1);
			await expect(tryLink(ids['mock-embed'])).toHaveCount(0);
			await page.getByTestId('model-type-filter').click();
			await page.getByRole('option', {name: t('developer.model_type.image'), exact: true}).click();
			await expect(page.locator('[data-testid^="model-row-"]')).toHaveCount(1);
			await expect(page.getByTestId(`model-row-${ids['mock-image']}`)).toBeVisible();
		} finally {
			await api.post(`/api/v1/developer/keys/${key.id}/revoke`);
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
		}
	});

	test('a provider with only Cohere\'s v2 rerank answers v1 requests', async ({page, t, api, seed}) => {
		const provider = await api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('Cohere'), base_url: `${MOCK_LLM_URL}/media`, api_key: MOCK_LLM_KEY, protocols: ['rerank_v2']});
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('rerank-key'));
		try {
			expect((await api.post(`/api/v1/admin/providers/${provider.id}/sync`)).success).toBe(true);
			const synced: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
			const model = synced.find(candidate => candidate.model_id.endsWith('/mock-rerank'))!;
			await api.put(`/api/v1/admin/models/${model.id}/pricing`, {pricing: {...PRICES['mock-rerank'], tiers: []}});
			const response = await page.request.post('/openai/v1/rerank', {
				headers: {authorization: `Bearer ${key.token}`},
				failOnStatusCode: false,
				data: {model: model.model_id, query: 'oxide', documents: ['iron', {text: 'rust', id: 7}], return_documents: true},
			});
			expect(response.status(), await response.text()).toBe(200);
			expect((await response.json()).results.map((result: {document: unknown}) => result.document)).toEqual([{text: 'iron'}, {text: 'rust', id: 7}]);
			const log = await waitForLog(api, key.id, response.headers()['x-request-id']);
			expect(Number(log.cost_total)).toBeCloseTo(MEDIA_USAGE.searchUnits * PRICES['mock-rerank'].per_search, 9);

			await openProviderPage(page, provider.id, 'endpoints');
			await expect(page.getByTestId('provider-protocol-rerank_v2')).toContainText(t('developer.protocol.rerank_v2'));
			await expect(page.getByTestId('provider-protocol-rerank_v2')).toContainText('/v2/rerank');
		} finally {
			await api.post(`/api/v1/developer/keys/${key.id}/revoke`);
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
		}
	});

	test('a System One provider answers /systemone and /decisions, billed and logged', async ({page, t, api, seed}) => {
		const provider = await api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('SystemOne'), base_url: `${MOCK_LLM_URL}/systemone`, api_key: MOCK_LLM_KEY, protocols: ['systemone']});
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('systemone-key'));
		try {
			const saved = await api.post(`/api/v1/admin/providers/${provider.id}/test`);
			expect(saved.models_found, JSON.stringify(saved)).toBeGreaterThan(0);
			const inline = await api.post('/api/v1/admin/providers/test', {kind: 'OPENAI_COMPAT', base_url: `${MOCK_LLM_URL}/systemone`, api_key: MOCK_LLM_KEY, protocols: ['systemone']});
			expect(inline.models_found, JSON.stringify(inline)).toBeGreaterThan(0);
			const sync = await api.post(`/api/v1/admin/providers/${provider.id}/sync`);
			expect(sync.success, JSON.stringify(sync)).toBe(true);
			const synced: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
			const model = synced.find(candidate => candidate.model_id.endsWith('/mock-jev'));
			expect(model, 'mock-jev among the synced models').toBeTruthy();
			await api.put(`/api/v1/admin/models/${model!.id}/pricing`, {pricing: {input: 5, output: 0, tiers: []}});

			const auth = {authorization: `Bearer ${key.token}`};
			const listed = await page.request.get('/openai/v1/models?type=systemone', {headers: auth});
			const listedIds = (await listed.json()).data.map((entry: {id: string}) => entry.id);
			expect(listedIds).toContain(model!.model_id);
			expect(listedIds).not.toContain(seed.model.publicId);

			const cost = (MEDIA_USAGE.systemOneTokens * 5) / 1e6;
			const native = await page.request.post('/openai/v1/systemone', {
				headers: auth,
				failOnStatusCode: false,
				data: {model: model!.model_id, state: 'Please BLOCKME', questions: {flagged: {type: 'noul', instructions: 'Is the message flagged?', criteria: {true: ['BLOCKME']}}}},
			});
			expect(native.status(), await native.text()).toBe(200);
			expect((await native.json()).answers.flagged).toEqual({type: 'noul', noul: 0.95});
			const decision = await page.request.post('/openai/v1/decisions', {
				headers: auth,
				failOnStatusCode: false,
				data: {model: model!.model_id, input: 'Is rust a metal oxide?', questions: [{type: 'predicate', instructions: 'Answer yes or no.'}]},
			});
			expect(decision.status(), await decision.text()).toBe(200);
			expect((await decision.json()).answers[0].probability).toBe(0.05);

			for (const [response, type] of [
				[native, 'gateway.systemone'],
				[decision, 'gateway.decisions'],
			] as const) {
				const log = await waitForLog(api, key.id, response.headers()['x-request-id']);
				expect(log.request_type).toBe(type);
				expect(log.status, type).toBe('success');
				expect(Number(log.cost_total), type).toBeCloseTo(cost, 9);
			}

			await page.goto('/developer/endpoints');
			await expect(page.getByTestId('gateway-route-systemone')).toContainText(t('developer.model_type.systemone'));
			await page.goto('/developer/models');
			await expect(page.getByTestId(`model-type-${model!.model_id}`)).toHaveText(t('developer.model_type.systemone'));
		} finally {
			await api.post(`/api/v1/developer/keys/${key.id}/revoke`);
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
		}
	});

	test('a gateway model of embedding targets falls back past a failing one', async ({page, api, seed}) => {
		const down = await api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('MediaDown'), base_url: `${MOCK_LLM_URL}/media-down`, api_key: MOCK_LLM_KEY, protocols: ['embeddings']});
		const up = await api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('MediaUp'), base_url: `${MOCK_LLM_URL}/media`, api_key: MOCK_LLM_KEY, protocols: ['embeddings']});
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('media-fallback-key'));
		const name = uniqueName('e2e-embed');
		let gatewayModelId = '';
		try {
			const embedModel = async (provider: {id: string}) => {
				expect((await api.post(`/api/v1/admin/providers/${provider.id}/sync`)).success).toBe(true);
				const synced: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
				const model = synced.find(candidate => candidate.model_id.endsWith('/mock-embed'))!;
				await api.patch(`/api/v1/admin/models/${model.id}`, {output_modalities: ['EMBEDDINGS']});
				return model;
			};
			const [failing, answering] = [await embedModel(down), await embedModel(up)];
			const gateway = await api.post('/api/v1/admin/gateway-models', {
				name,
				enabled: true,
				retries: 0,
				first_chunk_timeout_ms: null,
				aliases: [],
				targets: [
					{model_id: failing.id, priority: 0, weight: 1},
					{model_id: answering.id, priority: 1, weight: 1},
				],
			});
			gatewayModelId = gateway.id;

			const response = await page.request.post('/openai/v1/embeddings', {
				headers: {authorization: `Bearer ${key.token}`},
				failOnStatusCode: false,
				data: {model: name, input: ['first']},
			});
			expect(response.status(), await response.text()).toBe(200);
			expect(response.headers()['x-oxide-model']).toBe(answering.model_id);
			const log = await waitForLog(api, key.id, response.headers()['x-request-id']);
			expect(log.gateway_model_id).toBe(gatewayModelId);
			expect(log.served_model_id).toBe(answering.model_id);
		} finally {
			if (gatewayModelId) await api.delete(`/api/v1/admin/gateway-models/${gatewayModelId}`);
			await api.post(`/api/v1/developer/keys/${key.id}/revoke`);
			await api.delete(`/api/v1/admin/providers/${down.id}`);
			await api.delete(`/api/v1/admin/providers/${up.id}`);
		}
	});
});
