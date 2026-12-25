// Fills an empty OxideChat with data to develop against. Bun loads the SEED_* settings from .env next to this file; see README.md.
import {mkdirSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';

const BASE = 'http://127.0.0.1:8080';
const PASSWORD = 'Dev-Passw0rd!';
const LOGINS_FILE = resolve(import.meta.dir, '../../.data/boat-dev.json');
const HISTORY_DAYS = 30;

const env = process.env;
const list = (value?: string) => (value ?? '').split(',').map(item => item.trim()).filter(Boolean);
const settings = {
	kind: env.SEED_PROVIDER_KIND || 'OPENROUTER',
	baseUrl: env.SEED_PROVIDER_BASE_URL || 'https://openrouter.ai/api',
	apiKey: env.SEED_PROVIDER_API_KEY,
	chatModels: list(env.SEED_CHAT_MODELS),
	imageModel: env.SEED_IMAGE_MODEL,
	embeddingModel: env.SEED_EMBEDDING_MODEL,
};

type Model = {id: string; model_id: string; display_name: string; capabilities: string[]};
type Message = {id: string; role: string};

class Session {
	private cookie = '';

	async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
		const raw = typeof body === 'string';
		const response = await fetch(BASE + path, {
			method,
			headers: {cookie: this.cookie, ...(raw ? {} : {'content-type': 'application/json'}), ...headers},
			body: raw ? (body as string) : body === undefined ? undefined : JSON.stringify(body),
		});
		const cookies = response.headers.getSetCookie().map(cookie => cookie.split(';')[0]);
		if (cookies.length) this.cookie = cookies.join('; ');
		const text = await response.text();
		if (!response.ok) throw new Error(`${method} ${path} -> ${response.status}: ${text}`);
		return response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text;
	}

	get = (path: string) => this.call('GET', path);
	post = (path: string, body: unknown = {}) => this.call('POST', path, body);
	put = (path: string, body: unknown) => this.call('PUT', path, body);
	patch = (path: string, body: unknown) => this.call('PATCH', path, body);

	/** Runs one chat turn to its end; a turn that fails still answers 200 and says so in an `error` event. */
	async turn(chatId: string, model: Model, content: string, extra: Record<string, unknown> = {}) {
		const events: string = await this.post(`/api/v1/chats/${chatId}/stream`, {content, model_key: model.model_id, ...extra});
		const failed = events.split('\n').find(line => line.startsWith('data: ') && JSON.parse(line.slice(6)).type === 'error');
		if (failed) console.warn(`  ! "${content.slice(0, 40)}" on ${model.model_id}: ${failed.slice(6)}`);
	}

	async chat(model: Model, prompts: string[], extra: Record<string, unknown> = {}): Promise<string> {
		const chat = await this.post('/api/v1/chats', {is_temporary: false});
		for (const prompt of prompts) await this.turn(chat.id, model, prompt, extra);
		return chat.id;
	}
}

/** Runs SQL in the dev database, for history the API cannot backdate. */
function sql(query: string): string {
	const run = Bun.spawnSync(['docker', 'exec', 'oxidechat-db', 'psql', '-U', 'postgres', '-d', 'oxidechat', '-v', 'ON_ERROR_STOP=1', '-Atqc', query]);
	if (!run.success) throw new Error(run.stderr.toString());
	return run.stdout.toString().trim();
}

const admin = new Session();
if (!(await admin.get('/api/v1/base')).needs_setup) {
	console.log('The database already has users, nothing to seed. Start over with setup.sh --reset-db.');
	process.exit(0);
}
if (!settings.apiKey || !settings.chatModels.length) {
	console.log('SEED_PROVIDER_API_KEY or SEED_CHAT_MODELS is not set, so nothing was seeded. Fill in scripts/boat/.env and run setup.sh again.');
	process.exit(0);
}

console.log('Provider and models');
await admin.post('/api/v1/auth/setup', {email: 'admin@example.com', username: 'admin', password: PASSWORD});
const provider = await admin.post('/api/v1/admin/providers', {kind: settings.kind, name: 'Dev provider', base_url: settings.baseUrl, api_key: settings.apiKey});
const sync = await admin.post(`/api/v1/admin/providers/${provider.id}/sync`);
if (!sync.success) throw new Error(`Syncing the provider failed: ${JSON.stringify(sync)}`);
const models: Model[] = await admin.get(`/api/v1/admin/providers/${provider.id}/models`);
const findModel = (name: string) => {
	const model = models.find(candidate => candidate.model_id === name || candidate.model_id.endsWith(`/${name}`));
	if (!model) throw new Error(`The provider has no model "${name}" among its ${models.length} models`);
	return model;
};
const chatModels = settings.chatModels.map(findModel);
const [main] = chatModels as [Model];
await admin.patch('/api/v1/admin/config', {default_model_id: main.id, title_generation: {enabled: true, model_id: null}});

console.log('Users, teams and budgets');
const me = await admin.get('/api/v1/users/@me');
const createUser = (name: string) => admin.post('/api/v1/admin/users', {email: `${name}@example.com`, username: name, password: PASSWORD, roles: ['user']});
const lead = await createUser('lead');
const member = await createUser('member');
const engineering = await admin.post('/api/v1/admin/teams', {name: 'Engineering', description: 'Builds the product', allow_all_models: true, member_ids: [me.id, lead.id, member.id]});
await admin.put(`/api/v1/admin/teams/${engineering.id}/members/${lead.id}/role`, {role: 'admin'});
const marketing = await admin.post('/api/v1/admin/teams', {name: 'Marketing', description: 'May only use one model', allow_all_models: false, member_ids: [me.id, member.id], model_ids: [main.id]});

const login = async (name: string) => {
	const session = new Session();
	await session.post('/api/v1/auth/login', {email: `${name}@example.com`, password: PASSWORD});
	return session;
};
const memberSession = await login('member');
const createKey = (session: Session, name: string, team_id: string) => session.post('/api/v1/developer/keys', {name, team_id, scopes: ['inference:read', 'inference:write'], service_account: false});
const adminKey = await createKey(admin, 'Local tools', engineering.id);
const memberKey = await createKey(memberSession, 'Campaign script', marketing.id);

console.log(`${HISTORY_DAYS} days of usage`);
const owners = [
	[me.id, engineering.id, adminKey.id],
	[lead.id, engineering.id, null],
	[member.id, marketing.id, memberKey.id],
	[member.id, marketing.id, null],
];
const uuid = (value: string | null) => (value ? `'${value}'::uuid` : 'NULL::uuid');
sql(`WITH owners(n, user_id, team_id, key_id) AS (VALUES ${owners.map((owner, n) => `(${n}, ${owner.map(uuid).join(', ')})`).join(', ')}),
	models(n, id, name) AS (VALUES ${chatModels.map((model, n) => `(${n}, '${model.id}'::uuid, '${model.model_id.replaceAll("'", "''")}')`).join(', ')}),
	picks AS MATERIALIZED (
		SELECT floor(random() * ${owners.length})::int AS owner, floor(random() * ${chatModels.length})::int AS model, gen_random_uuid() AS request_id,
			(200 + random() * 6000)::int AS input, (50 + random() * 1500)::int AS output, random() < 0.04 AS failed,
			now() - interval '10 minutes' - random() * interval '${HISTORY_DAYS} days' AS at
		FROM generate_series(1, 3000)),
	rows AS MATERIALIZED (
		SELECT o.user_id, o.team_id, o.key_id, m.id AS model_id, m.name, p.request_id, p.input, p.output, p.failed, p.at,
			round((p.input * 1.0 + p.output * 4.0) / 1000000, 6) AS cost
		FROM picks p JOIN owners o ON o.n = p.owner JOIN models m ON m.n = p.model
		WHERE extract(isodow FROM p.at) < 6 OR random() < 0.25),
	logs AS (
		INSERT INTO gateway_request_logs (request_id, user_id, team_id, api_key_id, model_id, public_model_id, provider, request_type, status, status_code,
			error_category, finish_reason, streaming, latency_ms, input_tokens, output_tokens, cost_total, created_at)
		SELECT request_id, user_id, team_id, key_id, model_id, name, 'Dev provider', 'gateway.chat', CASE WHEN failed THEN 'error' ELSE 'success' END,
			CASE WHEN failed THEN 502 ELSE 200 END, CASE WHEN failed THEN 'upstream' END, CASE WHEN failed THEN NULL ELSE 'stop' END,
			random() < 0.7, (400 + random() * 8000)::int, CASE WHEN failed THEN 0 ELSE input END, CASE WHEN failed THEN 0 ELSE output END,
			CASE WHEN failed THEN 0 ELSE cost END, at
		FROM rows WHERE key_id IS NOT NULL)
	INSERT INTO usage_events (user_id, team_id, api_key_id, model_id, provider_id, request_type, input_tokens, output_tokens, cost_total, created_at)
	SELECT user_id, team_id, key_id, model_id, '${provider.id}', CASE WHEN key_id IS NULL THEN 'chat' ELSE 'gateway.chat' END, input, output, cost, at
	FROM rows WHERE NOT failed`);

const createBudget = async (name: string, amount: string, kind: string, target: {kind: string; id: string}) => {
	const budget = await admin.post('/api/v1/admin/budgets', {name, amount, kind, interval: 'monthly', reset_strategy: 'rolling', on_exceed: 'block'});
	await admin.put(`/api/v1/admin/budgets/${budget.id}/assignments`, {targets: [target]});
};
const memberSpend = Number(sql(`SELECT COALESCE(SUM(cost_total), 0) FROM usage_events WHERE user_id = '${member.id}'`));
await createBudget('Engineering monthly', '100', 'pooled', {kind: 'team', id: engineering.id});
await createBudget('Member monthly (nearly used up)', (memberSpend * 1.1 + 0.5).toFixed(2), 'per_user', {kind: 'user', id: member.id});

console.log('Tools');
const createTool = (name: string, display_name: string, builtin_id: string, description: string, functions: Record<string, string>) =>
	admin.post('/api/v1/admin/tools', {
		name,
		display_name,
		description,
		source_kind: 'BUILTIN',
		source_config: {builtin_id},
		can_test: false,
		functions: Object.entries(functions).map(([fn, input]) => ({name: fn, description, input_schema: {type: 'object', properties: {[input]: {type: 'string'}}, required: [input]}})),
	});
await createTool('agents', 'Subagents', 'agents', 'Start a subagent that works on a task on its own', {spawn_agent: 'task'});
const knowledgeTool = await createTool('knowledge_search', 'Knowledge Search', 'knowledge', 'Search the attached knowledge bases', {knowledge_search: 'query'});

let knowledgeBaseId: string | undefined;
if (settings.embeddingModel) {
	console.log('Knowledge base');
	const name = 'Main database';
	const setup = await admin.post('/api/v1/admin/rag/connections', {name, kind: 'pgvector', mode: 'managed', url: null, secret: null, embedding: {model_id: findModel(settings.embeddingModel).id, dimensions: null}});
	await admin.put('/api/v1/admin/rag', {reranker: {model_id: null, top_n: 6}, defaults: {connection_id: setup.connections.find((item: {name: string}) => item.name === name).id}});
	const base = await admin.post('/api/v1/knowledge-bases', {name: 'OxideChat docs', description: 'The documentation of this repository', scope: 'installation'});
	await admin.put(`/api/v1/knowledge-bases/${base.id}/assignments`, {targets: [{kind: 'everyone'}]});
	for (const file of ['README.md', 'CONTRIBUTING.md', 'docs/agents/chat.md', 'docs/agents/gateway.md']) {
		const content = await Bun.file(resolve(import.meta.dir, '../..', file)).text();
		await admin.call('POST', `/api/v1/knowledge-bases/${base.id}/documents?filename=${encodeURIComponent(file.replaceAll('/', '-'))}`, content);
	}
	for (let i = 0; i < 60; i++) {
		const documents: {filename: string; status: string}[] = await admin.get(`/api/v1/knowledge-bases/${base.id}/documents`);
		if (documents.every(document => document.status === 'ready')) knowledgeBaseId = base.id;
		if (knowledgeBaseId || documents.some(document => document.status === 'failed')) break;
		await Bun.sleep(2000);
	}
	if (!knowledgeBaseId) console.warn('  ! some documents were not indexed; see Settings > Knowledge');
}

console.log('Chats');
await admin.chat(main, [
	'Explain what a Rust lifetime is, in three sentences.',
	'Show a short code example of it.',
	'Now rewrite that example so that it does not compile, and explain the error.',
	'Compare lifetimes with garbage collection in a Markdown table with three rows.',
]);
const branched = await admin.chat(main, ['Suggest a name for a small coffee shop.']);
const answer = (await admin.get(`/api/v1/chats/${branched}/messages`)).find((message: Message) => message.role === 'assistant');
if (answer) await admin.turn(branched, main, 'Suggest a name for a small coffee shop.', {skip_user_message: true, regenerate_from_message_id: answer.id});
const reasoning = chatModels.find(model => model.capabilities.includes('REASONING_EFFORT_LOW'));
if (reasoning) await admin.chat(reasoning, ['A bat and a ball cost 1.10 together. The bat costs 1.00 more than the ball. What does the ball cost?'], {reasoning_effort: 'low'});
const notes = await admin.call('POST', '/api/v1/files?purpose=chat_attachment&filename=meeting-notes.txt', 'Meeting on Monday.\nWe ship version 1.0 on Friday.\nAnna writes the release notes, Ben tests the update.\n');
await admin.chat(main, ['Who does what until when? Answer as a list.'], {parts: [{type: 'file', attachment_id: notes.id, filename: 'meeting-notes.txt'}]});
if (knowledgeBaseId) await admin.chat(main, ['Search the knowledge base: how do I name a branch in this project?'], {tools_enabled: [knowledgeTool.id], knowledge_base_ids: [knowledgeBaseId]});
await memberSession.chat(main, ['Write a two-line slogan for a chat app.', 'Make it funnier.']);

if (settings.imageModel) {
	const imageTool = await createTool('imagegen', 'Image Generation', 'imagegen', 'Generate an image from a prompt. It is shown to the user automatically, so never link or embed it', {generate: 'prompt'});
	await admin.put(`/api/v1/admin/tools/${imageTool.id}/settings`, {settings: {image_model_id: findModel(settings.imageModel).id}});
	await admin.chat(main, ['Generate an image of a crab made of rusty metal, then describe it in one sentence.'], {tools_enabled: [imageTool.id]});
}

console.log('Gateway requests');
for (const model of chatModels) {
	await new Session().call('POST', '/openai/v1/chat/completions', {model: model.model_id, max_tokens: 200, messages: [{role: 'user', content: 'Say hello in one word.'}]}, {authorization: `Bearer ${adminKey.token}`}).catch(error => console.warn(`  ! ${error.message}`));
}

mkdirSync(resolve(LOGINS_FILE, '..'), {recursive: true});
writeFileSync(LOGINS_FILE, JSON.stringify({url: 'http://localhost:8080', password: PASSWORD, users: ['admin@example.com', 'lead@example.com', 'member@example.com'], gateway_api_key: adminKey.token}, null, 2), {mode: 0o600});
console.log(`Logins and a gateway API key are in ${LOGINS_FILE}`);
