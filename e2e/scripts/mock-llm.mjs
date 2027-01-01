import http from 'node:http';
import {MEDIA_USAGE} from '../tests/support/constants.ts';

const port = Number(process.env.MOCK_LLM_PORT ?? 3103);

export const USAGE = {prompt_tokens: 1000, completion_tokens: 2000};
export const REPORTED_COST = 86;

const MODELS = ['mock-chat', 'mock-error', 'mock-slow'];
const MEDIA_MODELS = ['mock-embed', 'mock-rerank', 'mock-decide', 'mock-image', 'mock-whisper', 'mock-tts', 'mock-ocr', 'mock-code', 'mock-moderation'];
const SYSTEM_ONE_MODELS = ['mock-jev'];
// Under /chonk: the Mistral models of the Chonk easter egg, one per cat.
const CHONK_MODELS = ['mistral-large-4', 'mistral-5-nano', 'mistral-5-flash'];

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
// What Cortecs adds to every model with `?extended=true`: its upstream providers, EUR prices and latency in seconds.
const CORTECS_DETAILS = {
	pricing: {currency: 'EUR', input_token: 1, output_token: 2},
	providers: ['berget', 'tensorix'],
	context_size: 128000,
	max_output_tokens: 32000,
	providers_details: {
		berget: {pricing: {currency: 'EUR', input_token: 1, output_token: 2}, quantization: 'fp8', metrics: {throughput: 80, latency: 0.4, ttft: 0.3, uptime: 1}},
		tensorix: {pricing: {currency: 'EUR', input_token: 1.5, output_token: 3}, max_output_tokens: 8000, metrics: {throughput: 120, latency: 0.25, ttft: 0.2, uptime: 0.98}},
	},
};
const BULK_MODELS = Array.from({length: 120}, (_, i) => `bulk-model-${String(i + 1).padStart(3, '0')}`);

function lastUserText(body) {
	const messages = body.messages ?? [];
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (message.role !== 'user') continue;
		if (typeof message.content === 'string') return message.content;
		if (Array.isArray(message.content)) {
			return message.content
				.filter(part => part.type === 'text')
				.map(part => part.text)
				.join(' ');
		}
	}
	return '';
}

function systemPromptText(body) {
	return (body.messages ?? [])
		.filter(message => message.role === 'system')
		.map(message => (typeof message.content === 'string' ? message.content : ''))
		.join('\n');
}

const INTERACTIVE_DEMO_REPLY = [
	'Here is your interactive budget planner:',
	'',
	'<State amount={100} includeTax={false} plan="starter" count={1} />',
	'<Card title="Budget Planner" description="Adjust values locally.">',
	'  <Script>window.__pwned = true;</Script>',
	'  <EvilWidget secret="leak">SHOULD_NOT_RENDER</EvilWidget>',
	'  <Box>',
	'    <img src="invalid" onerror="window.__pwned = true" />',
	'    **Markdown inside the card**',
	'    [Unsafe link](javascript:void(0)) and [Safe link](https://example.com/)',
	'  </Box>',
	'  <Slider bind="amount" label="Amount" min={50} max={500} step={50} prefix="$" />',
	'  <Checkbox bind="includeTax" label="Include tax" />',
	'  <Select bind="plan" label="Plan" options={["starter", "pro", "enterprise"]} />',
	'  <Box columns={2}>',
	'    <Metric label="Total" value={round(amount * (includeTax ? 1.2 : 1), 2)} />',
	'    <Metric label="Steps" value={count} />',
	'  </Box>',
	'  <Chart type="bar" title="Breakdown" data={[{label: "Base", value: amount}, {label: "Total", value: round(amount * (includeTax ? 1.2 : 1), 2)}]} />',
	'  <Table columns={["Item", "Value"]} rows={[["Plan", plan], ["Total", round(amount * (includeTax ? 1.2 : 1), 2)]]} sortable />',
	'  <Box direction="row" gap="sm">',
	'    <Button label="Add step" variant="outline" set="count = count + 1" />',
	'    <Button label="More" action="details" prompt="Explain the selected plan" />',
	'    <Button label="Apply plan" action="apply_plan" payload={{plan, amount, includeTax, count}} />',
	'  </Box>',
	'</Card>',
	'',
	'Adjust the controls or click Apply plan.',
].join('\n');

const INTERACTIVE_WIDGETS_DEMO_REPLY = [
	'Here are the interactive widgets:',
	'',
	'<State showExtra={false} mode="monthly" choices={["fast"]} done={["step1"]} />',
	'<Card title="Widgets Demo">',
	'  <Switch bind="showExtra" label="Show extra" />',
	'  <Show when={showExtra}>',
	'    <Callout variant="tip" title="Extra"><Text>Now visible</Text></Callout>',
	'  </Show>',
	'  <Accordion title="FAQ"><Text>Answer text</Text></Accordion>',
	'  <Timeline title="Flow"><Step title="Prepare" description="Build the system prompt" tone="warning" /><Step title="Render" description="Split markdown and widgets" tone="success"><Text>Live UI</Text></Step></Timeline>',
	'  <Progress value={60} max={100} label="Progress" />',
	'  <Segmented bind="mode" label="Billing" options={[{value: "monthly", label: "Monthly"}, {value: "yearly", label: "Yearly"}]} />',
	'  <ChoiceCards bind="choices" label="Priorities" multi options={[{value: "fast", label: "Fast"}, {value: "cheap", label: "Cheap"}]} />',
	'  <Checklist bind="done" title="Steps" items={[{id: "step1", label: "First"}, {id: "step2", label: "Second"}]} />',
	'  <Quiz title="Check" questions={[{question: "2 + 2?", options: ["3", "4"], answer: 1, hint: "Even number", explanation: "Two plus two is four."}]} />',
	'  <Flashcards title="Terms" cards={[{front: "HTTP", back: "Hypertext Transfer Protocol"}, {front: "SQL", back: "Structured Query Language"}]} />',
	'  <Diagram title="Pipeline" nodes={[{id: "in", title: "Input"}, {id: "out", title: "Output"}]} edges={[{from: "in", to: "out", label: "run"}]} />',
	'  <Table columns={["Name", "Score"]} rows={[["Alpha", 10], ["Beta", 20], ["Gamma", 30], ["Delta", 40], ["Epsilon", 50], ["Zeta", 60]]} sortable searchable />',
	'  <Chart type="bar" title="Cashflow" unit="$" data={[{label: "Q1", value: -50}, {label: "Q2", value: 120}]} />',
	'  <Chart type="donut" title="Split" data={[{label: "A", value: 60}, {label: "B", value: 40}]} />',
	'</Card>',
].join('\n');

const drawsSvg = body => systemPromptText(body).includes('You draw vector graphics');

function replyFor(body) {
	if (lastUserText(body) === 'CHECK_CHAT_PROMPT' && systemPromptText(body).includes('Answer with a silver birch.')) return 'A silver birch.';
	// Guardrail checks ask for a JSON verdict; the marker BLOCKME makes the message match.
	if (body.response_format?.type === 'json_schema') {
		const matched = lastUserText(body).includes('BLOCKME');
		return JSON.stringify({matched, category: null, confidence: 0.95, reason: matched ? 'The message contains the blocked marker.' : 'Nothing to flag.'});
	}
	// The Images page: the reply is wrapped as chat models like to, and a change adds to the code it was sent.
	if (drawsSvg(body)) {
		const sent = lastUserText(body).match(/<svg[\s\S]*<\/svg>/)?.[0];
		return `Here it is:\n\`\`\`svg\n${(sent ?? STUDIO_SVG).replace('</svg>', `<g id="${sent ? 'added' : 'drawn'}"><path d="M0 0h4v4z"/></g></svg>`)}\n\`\`\``;
	}
	const last = (body.messages ?? []).at(-1);
	const result = lastUserText(body).match(/<subagent_result[^>]*>\n([\s\S]*?)\n<\/subagent_result>/);
	if (last?.role === 'user' && result) return `Mock summary: ${result[1]}`;
	if (last?.role === 'user' && lastUserText(body).includes('INTERACTIVE_WIDGETS_DEMO') && systemPromptText(body).includes('native interactive UI components')) {
		return INTERACTIVE_WIDGETS_DEMO_REPLY;
	}
	if (last?.role === 'user' && lastUserText(body).includes('INTERACTIVE_DEMO') && systemPromptText(body).includes('native interactive UI components')) {
		return INTERACTIVE_DEMO_REPLY;
	}
	if (last?.role === 'tool' && String(last.content).includes('agent_id')) return 'Mock: started the subagents.';
	if (last?.role === 'tool' && officeCall(body)) return `Mock document: ${documentTexts(last.content).join(' | ')}`;
	if (last?.role === 'tool') {
		let source;
		try {
			source = JSON.parse(typeof last.content === 'string' ? last.content : last.content?.[0]?.text ?? '{}').sources?.[0];
		} catch {
			source = undefined;
		}
		return source ? `Mock answer: ${source.text} [${source.n}]` : 'Mock answer: nothing found';
	}
	return `Mock reply: ${lastUserText(body)}`;
}

// Calls the knowledge tool once when it is offered, then answers from its first source.
function wantsKnowledge(body) {
	const offered = (body.tools ?? []).some(tool => tool.function?.name === 'knowledge_search');
	return offered && (body.messages ?? []).at(-1)?.role === 'user';
}

// "CALL word_search {"query": "rent"}" in the message calls that tool of Word when it is offered.
function officeCall(body) {
	const [, name, args] = lastUserText(body).match(/CALL (word_\w+) (\{.*\})/) ?? [];
	return (body.tools ?? []).some(tool => tool.function?.name === name) ? {name, arguments: args} : null;
}

// Every text in a tool result, which is plain text instead of JSON when the tool failed.
function documentTexts(content) {
	const texts = value => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(texts) : []);
	try {
		return texts(JSON.parse(content));
	} catch {
		return [content];
	}
}

// When the agent tools are offered, searches for mock-slow, then starts two subagents: one on the chat's own model
// (mock-chat), which answers at once, and one on mock-slow.
function agentCalls(body) {
	const spawn = (body.tools ?? []).find(tool => tool.function?.name === 'spawn_agent');
	const last = (body.messages ?? []).at(-1);
	if (!spawn) return null;
	const call = (index, name, args) => ({index, id: `call_agent_${index}`, type: 'function', function: {name, arguments: JSON.stringify(args)}});
	if (last?.role === 'user' && !lastUserText(body).includes('<subagent_result')) return [call(0, 'search_models', {query: 'mock-slow'})];
	if (last?.role !== 'tool' || !String(last.content).includes('"models"')) return null;
	const slow = JSON.parse(last.content).models.find(model => model.id.endsWith('mock-slow'))?.id;
	return [call(1, 'spawn_agent', {task: 'Fast task'}), call(2, 'spawn_agent', {task: 'Slow task', model: slow})];
}

function usage() {
	return {...USAGE, total_tokens: USAGE.prompt_tokens + USAGE.completion_tokens, cost: REPORTED_COST};
}

function readBody(req) {
	return new Promise((resolve, reject) => {
		let data = '';
		req.on('data', chunk => (data += chunk));
		req.on('end', () => {
			try {
				resolve(data ? JSON.parse(data) : {});
			} catch (error) {
				reject(error);
			}
		});
		req.on('error', reject);
	});
}

function sendJson(res, status, value) {
	res.writeHead(status, {'content-type': 'application/json'});
	res.end(JSON.stringify(value));
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function readRaw(req) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		req.on('data', chunk => chunks.push(chunk));
		req.on('end', () => resolve(Buffer.concat(chunks)));
		req.on('error', reject);
	});
}

function formFields(raw) {
	const fields = {};
	for (const match of raw.toString('latin1').matchAll(/name="([^"]+)"(?:; filename="[^"]*")?\r\n(?:Content-Type: [^\r]*\r\n)?\r\n/g)) {
		fields[match[1]] = [...(fields[match[1]] ?? []), match.index];
	}
	const text = (name, index = 0) => {
		const at = fields[name]?.[index];
		if (at === undefined) return undefined;
		const rest = raw.toString('latin1').slice(at);
		const start = rest.indexOf('\r\n\r\n') + 4;
		return rest.slice(start, rest.indexOf('\r\n', start));
	};
	return {count: name => fields[name]?.length ?? 0, text};
}

function imageReply(count) {
	return {
		created: Math.floor(Date.now() / 1000),
		data: Array.from({length: count}, () => ({b64_json: PNG})),
		usage: {input_tokens: MEDIA_USAGE.imageInput, output_tokens: MEDIA_USAGE.imageOutput, total_tokens: MEDIA_USAGE.imageInput + MEDIA_USAGE.imageOutput},
	};
}

// Under /studio: an OpenRouter-like router with a picture model and a vector model, for the Images page.
const STUDIO_MODELS = [
	{
		id: 'studio/paint',
		name: 'Studio Paint',
		architecture: {input_modalities: ['text', 'image'], output_modalities: ['image']},
		supported_parameters: {aspect_ratio: {type: 'enum', values: ['1:1', '16:9']}, n: {type: 'range', min: 1, max: 4}, input_references: {type: 'range', min: 0, max: 4}},
	},
	{
		id: 'studio/vector',
		name: 'Studio Vector',
		architecture: {input_modalities: ['text', 'image'], output_modalities: ['image']},
		supported_parameters: {aspect_ratio: {type: 'enum', values: ['1:1']}, output_format: {type: 'enum', values: ['svg']}, n: {type: 'range', min: 1, max: 1}, input_references: {type: 'range', min: 0, max: 1}},
	},
	{
		id: 'recraft/remove-background',
		name: 'Recraft Remove Background',
		architecture: {input_modalities: ['image'], output_modalities: ['image']},
		supported_parameters: {n: {type: 'range', min: 1, max: 1}, input_references: {type: 'range', min: 1, max: 1}},
	},
];
// The script must never reach a user.
const STUDIO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><script>alert(1)</script><g id="sky"><rect width="64" height="64" fill="#0ea5e9"/></g><g id="sun"><circle cx="32" cy="32" r="12" fill="#facc15"/></g><text x="4" y="60">Hello</text></svg>';

async function studio(req, res, path) {
	if (req.method === 'GET' && path.startsWith('/v1/models')) return sendJson(res, 200, {data: []});
	if (req.method === 'GET' && path === '/v1/images/models') return sendJson(res, 200, {data: STUDIO_MODELS});
	if (req.method !== 'POST' || path !== '/v1/images') return sendJson(res, 404, {error: {message: `mock: no studio route for ${req.method} ${path}`}});
	const body = await readBody(req);
	await new Promise(resolve => setTimeout(resolve, 700));
	if (body.provider?.only && !body.provider.only.includes('studio')) return sendJson(res, 404, {error: {message: 'mock: no allowed providers are available', code: 404}});
	if (body.prompt?.includes('REFUSEME')) return sendJson(res, 400, {error: {message: 'mock: this prompt was refused', code: 400}});
	if (body.model === 'recraft/remove-background' && (body.prompt || body.background || body.input_references?.length !== 1)) return sendJson(res, 400, {error: {message: 'mock: it only takes one picture', code: 400}});
	const vector = body.model === 'studio/vector';
	if (vector && body.output_format !== 'svg') return sendJson(res, 400, {error: {message: 'mock: vector models return svg only', code: 400}});
	if (vector && body.input_references?.some(reference => !reference.image_url.url.startsWith('data:image/png'))) return sendJson(res, 400, {error: {message: 'mock: references must be pictures', code: 400}});
	const image = vector ? {b64_json: Buffer.from(STUDIO_SVG).toString('base64'), media_type: 'image/svg+xml'} : {b64_json: PNG, media_type: 'image/png'};
	return sendJson(res, 200, {created: 0, data: Array.from({length: body.n ?? 1}, () => image), usage: {cost: 0.04 * (body.n ?? 1)}});
}

// Under /painters/<vendor>: the image APIs of other providers with a real model each, refusing what the real API does not take.
const PAINTERS = {
	openai: {models: ['gpt-image-2.6-flare'], refuses: ['aspect_ratio', 'resolution']},
	cortecs: {models: ['gemini-3.1-flash-image'], refuses: ['aspect_ratio', 'resolution', 'quality', 'output_format', 'background', 'mask']},
	google: {models: ['gemini-nano-banana-3']},
};

function painterModels(vendor, listsAll) {
	if (vendor === 'google') return {models: PAINTERS.google.models.map(id => ({name: `models/${id}`, supportedGenerationMethods: ['generateContent']}))};
	const listed = vendor === 'openai' || listsAll ? PAINTERS[vendor].models : [];
	return {object: 'list', data: listed.map(id => ({id, object: 'model', tags: ['Image-Gen', 'Image-Edit'], providers: ['google'], input_modalities: ['text', 'image'], output_modalities: ['image']}))};
}

async function painters(req, res, url) {
	const [, , vendor, ...rest] = url.pathname.split('/');
	const path = `/${rest.join('/')}`;
	const painter = PAINTERS[vendor];
	const refuse = message => sendJson(res, 400, {error: {message: `mock ${vendor}: ${message}`, type: 'invalid_request_error'}});
	if (req.method === 'GET' && path === '/v1/models') return sendJson(res, 200, painterModels(vendor, url.searchParams.get('tag') === 'all'));
	const pause = new Promise(resolve => setTimeout(resolve, 700));
	if (vendor === 'google') {
		const body = await readBody(req);
		await pause;
		if (!path.endsWith('/interactions')) return refuse(`no route for ${path}`);
		const svg = body.generation_config?.image_config?.task === 'svg_layering';
		const image = svg ? {type: 'image', mime_type: 'image/svg+xml', data: Buffer.from(STUDIO_SVG).toString('base64')} : {type: 'image', mime_type: 'image/png', data: PNG};
		return sendJson(res, 200, {status: 'completed', steps: [{type: 'model_output', content: [image]}], usage: {total_input_tokens: 10, total_output_tokens: 1120}});
	}
	const edits = path === '/v1/images/edits';
	if (!edits && path !== '/v1/images/generations') return refuse(`no route for ${path}`);
	const form = edits ? formFields(await readRaw(req)) : undefined;
	const body = edits ? undefined : await readBody(req);
	const value = name => (form ? form.text(name) : body[name]);
	const refused = painter.refuses.find(name => (form ? form.count(name) : body[name] !== undefined));
	if (refused) return refuse(`unknown field ${refused}`);
	if (value('size') !== undefined && !/^\d+x\d+$/.test(value('size'))) return refuse('size must be pixels');
	if (value('output_format') === 'svg') return refuse('svg.model is missing');
	if (vendor === 'cortecs') {
		if (edits ? form.count('image') !== 1 : body.response_format !== 'b64_json') return refuse(edits ? 'one image per edit' : 'links are not read');
		const allowed = form ? Array.from({length: form.count('allowed_providers')}, (_, i) => form.text('allowed_providers', i)) : [body.allowed_providers ?? []].flat();
		if (value('prompt') === 'Check both providers' && (allowed.length !== 2 || !allowed.includes('scaleway'))) return refuse('missing routing fields');
		if (allowed.length && !allowed.includes('google')) return refuse('no allowed provider serves this model');
	}
	const reply = imageReply(Number(value('n') ?? 1));
	await pause;
	// Cortecs reports credits, millionths of a euro.
	return sendJson(res, 200, vendor === 'cortecs' ? {...reply, usage: {cost: 40000}} : reply);
}

// A read-only Qdrant collection someone else's pipeline filled; vectors match mock-embed's size.
const QDRANT_COLLECTIONS = {
	handbook: {
		size: 3,
		points: [
			{id: 1, vector: [0.1, 0.2, 0.3], payload: {page_content: 'Holidays are booked in the HR portal.', metadata: {title: 'Holidays', url: 'https://intranet.example/holidays', site: 'HR'}}},
			{id: 2, vector: [0.3, 0.2, 0.1], payload: {page_content: 'Expenses are paid monthly.', metadata: {title: 'Expenses', site: 'HR'}}},
			{id: 3, vector: [0.2, 0.2, 0.2], payload: {page_content: 'Servers are patched on Tuesdays.', metadata: {title: 'Servers', site: 'IT'}}},
		],
	},
	wide: {size: 4, points: []},
	// Every record lists who may see it in `oxide_access`; one lists nobody and must never be found.
	intranet: {
		size: 3,
		points: [
			{id: 1, vector: [0.1, 0.2, 0.3], payload: {page_content: 'Salary bands are reviewed in March.', oxide_access: ['HR Members']}},
			{id: 2, vector: [0.2, 0.2, 0.2], payload: {page_content: 'Deploys freeze on Fridays.', oxide_access: ['space:ENG', 'site-42/owners']}},
			{id: 3, vector: [0.3, 0.2, 0.1], payload: {page_content: 'Board minutes are confidential.'}},
		],
	},
};

function qdrantValue(point, key) {
	return key.split('.').reduce((value, part) => value?.[part], point.payload);
}

function qdrantMatches(point, filter) {
	return (filter?.must ?? []).every(condition => {
		const value = qdrantValue(point, condition.key);
		if (condition.match.any) return [value].flat().some(item => condition.match.any.includes(item));
		return value === condition.match.value;
	});
}

async function qdrant(req, res, path) {
	const [, collection, action] = path.match(/^\/collections\/([^/]+)(?:\/(?:points\/)?(\w+))?$/) ?? [];
	const found = QDRANT_COLLECTIONS[collection];
	if (req.method === 'GET' && path === '/') return sendJson(res, 200, {title: 'qdrant - vector search engine', version: '1.12.0'});
	if (req.method === 'GET' && path === '/collections') {
		return sendJson(res, 200, {result: {collections: Object.keys(QDRANT_COLLECTIONS).map(name => ({name}))}, status: 'ok'});
	}
	if (!found) return sendJson(res, 404, {status: {error: 'Not found: Collection'}});
	if (req.method === 'GET' && !action) {
		return sendJson(res, 200, {result: {status: 'green', points_count: found.points.length, config: {params: {vectors: {size: found.size, distance: 'Cosine'}}}}});
	}
	const body = await readBody(req);
	const points = found.points.filter(point => qdrantMatches(point, body.filter));
	if (action === 'facet') {
		const counts = new Map();
		for (const point of points) for (const label of [qdrantValue(point, body.key) ?? []].flat()) counts.set(label, (counts.get(label) ?? 0) + 1);
		return sendJson(res, 200, {result: {hits: [...counts].map(([value, count]) => ({value, count}))}});
	}
	if (action === 'scroll') return sendJson(res, 200, {result: {points: points.slice(0, body.limit).map(({id, payload}) => ({id, payload})), next_page_offset: null}});
	if (action === 'query') {
		const score = point => point.vector.reduce((sum, value, index) => sum + value * body.query[index], 0);
		const ranked = points.map(point => ({id: point.id, score: score(point), payload: point.payload})).sort((a, b) => b.score - a.score);
		return sendJson(res, 200, {result: {points: ranked.slice(0, body.limit)}});
	}
	return sendJson(res, 404, {status: {error: `mock: no qdrant route for ${req.method} ${path}`}});
}

async function media(req, res, path) {
	if (req.method === 'GET' && path === '/v1/models') {
		return sendJson(res, 200, {object: 'list', data: MEDIA_MODELS.map(id => ({id, object: 'model', created: 0, owned_by: 'mock'}))});
	}
	if (req.method !== 'POST') return sendJson(res, 404, {error: {message: `mock: no media route for ${req.method} ${path}`}});
	const multipart = (req.headers['content-type'] ?? '').startsWith('multipart/form-data');
	const raw = multipart ? await readRaw(req) : undefined;
	const body = multipart ? {} : await readBody(req);
	const form = raw ? formFields(raw) : undefined;
	const model = form ? form.text('model') : body.model;
	if (!MEDIA_MODELS.includes(model)) {
		return sendJson(res, 400, {error: {message: `mock: unexpected model ${model}`, type: 'invalid_request_error', param: 'model'}});
	}
	switch (path) {
		case '/v1/embeddings': {
			const inputs = Array.isArray(body.input) ? body.input : [body.input];
			return sendJson(res, 200, {
				object: 'list',
				model,
				data: inputs.map((_, index) => ({object: 'embedding', index, embedding: [0.1, 0.2, 0.3]})),
				usage: {prompt_tokens: MEDIA_USAGE.embeddingTokens, total_tokens: MEDIA_USAGE.embeddingTokens},
			});
		}
		case '/v1/rerank':
			return sendJson(res, 200, {
				model,
				results: body.documents.map((_, index) => ({index, relevance_score: 1 / (index + 1)})),
				usage: {total_tokens: MEDIA_USAGE.rerankTokens, search_units: MEDIA_USAGE.searchUnits},
			});
		case '/v1/completions': {
			const base = {id: `cmpl-mock-${Date.now()}`, object: 'text_completion', created: Math.floor(Date.now() / 1000), model};
			const usage = {prompt_tokens: MEDIA_USAGE.completionInput, completion_tokens: MEDIA_USAGE.completionOutput, total_tokens: MEDIA_USAGE.completionInput + MEDIA_USAGE.completionOutput};
			const choice = {index: 0, text: `a, b): ${body.suffix ?? ''}`, logprobs: null, finish_reason: 'stop'};
			if (!body.stream) return sendJson(res, 200, {...base, choices: [choice], usage});
			res.writeHead(200, {'content-type': 'text/event-stream'});
			res.write(`data: ${JSON.stringify({...base, choices: [choice]})}\n\n`);
			if (body.stream_options?.include_usage) res.write(`data: ${JSON.stringify({...base, choices: [], usage})}\n\n`);
			return res.end('data: [DONE]\n\n');
		}
		case '/v1/fim/completions':
			return sendJson(res, 200, {
				id: `fim-mock-${Date.now()}`,
				object: 'chat.completion',
				created: Math.floor(Date.now() / 1000),
				model,
				choices: [{index: 0, message: {role: 'assistant', content: `a, b): ${body.suffix}`}, finish_reason: 'stop'}],
				usage: {prompt_tokens: MEDIA_USAGE.completionInput, completion_tokens: MEDIA_USAGE.completionOutput, total_tokens: MEDIA_USAGE.completionInput + MEDIA_USAGE.completionOutput},
			});
		case '/v1/moderations':
		case '/v1/chat/moderations': {
			const inputs = path === '/v1/moderations' && Array.isArray(body.input) ? body.input : [body.input];
			const verdict = input => {
				const flagged = JSON.stringify(input).includes('BLOCKME');
				return {flagged, categories: {violence: flagged}, category_scores: {violence: flagged ? 0.95 : 0.01}};
			};
			return sendJson(res, 200, {id: `modr-mock-${Date.now()}`, model, results: inputs.map(verdict)});
		}
		case '/v2/rerank':
			if (body.return_documents !== undefined || body.documents.some(document => typeof document !== 'string')) return sendJson(res, 400, {message: 'mock: v2 takes only text documents'});
			return sendJson(res, 200, {results: body.documents.map((_, index) => ({index, relevance_score: 1 / (index + 1)})), meta: {billed_units: {search_units: MEDIA_USAGE.searchUnits}}});
		case '/v1/ocr':
			if (body.document?.type !== 'document_url') return sendJson(res, 400, {error: {message: "mock: expected a 'document_url' document", type: 'invalid_request_error'}});
			return sendJson(res, 200, {
				model,
				pages: Array.from({length: MEDIA_USAGE.ocrPages}, (_, index) => ({index, markdown: `# Page ${index + 1}`})),
				usage_info: {pages_processed: MEDIA_USAGE.ocrPages},
			});
		case '/v1/decisions':
			return sendJson(res, 200, {
				id: `dec-mock-${Date.now()}`,
				model,
				answers: body.questions.map(() => ({type: 'predicate', probability: 0.9})),
				usage: {input_tokens: MEDIA_USAGE.decisionTokens, output_tokens: 1},
			});
		case '/v1/images/generations':
			return sendJson(res, 200, imageReply(Number(body.n ?? 1)));
		case '/v1/images/edits':
			if (!form.count('image') && !form.count('image[]')) return sendJson(res, 400, {error: {message: "mock: missing 'image'", type: 'invalid_request_error'}});
			return sendJson(res, 200, imageReply(Number(form.text('n') ?? 1)));
		case '/v1/audio/transcriptions':
		case '/v1/audio/translations':
			if (!form?.count('file')) return sendJson(res, 400, {error: {message: "mock: missing 'file'", type: 'invalid_request_error'}});
			return sendJson(res, 200, {text: 'mock transcript', usage: {type: 'duration', seconds: MEDIA_USAGE.transcriptSeconds}});
		case '/v1/audio/speech':
			res.writeHead(200, {'content-type': 'audio/mpeg'});
			return res.end(Buffer.from(`ID3 mock speech: ${body.input}`));
		default:
			return sendJson(res, 404, {error: {message: `mock: no media route for ${req.method} ${path}`}});
	}
}

// A server with OpenAI's video API; a job completes with its second read, unless its prompt asks it to fail.
const videoJobs = new Map();
async function video(req, res, path) {
	if (path === '/v1/models') return sendJson(res, 200, {object: 'list', data: [{id: 'mock-video', object: 'model', created: 0, owned_by: 'mock'}]});
	if (req.method === 'POST' && path === '/v1/videos') {
		const isForm = (req.headers['content-type'] ?? '').startsWith('multipart/form-data');
		const form = isForm ? formFields(await readRaw(req)) : undefined;
		const body = form ? Object.fromEntries(['model', 'prompt', 'seconds', 'size'].map(name => [name, form.text(name)])) : await readBody(req);
		const job = {id: `video_mock_${Date.now()}`, object: 'video', model: body.model, status: 'queued', progress: 0, seconds: String(body.seconds ?? 4), size: body.size ?? '1280x720', error: null};
		videoJobs.set(job.id, {job, reads: 0, fails: body.prompt.includes('FAIL')});
		return sendJson(res, 200, job);
	}
	const [, , id, rest] = path.slice(1).split('/');
	const kept = videoJobs.get(id);
	if (!kept) return sendJson(res, 404, {error: {message: `mock: no video ${id}`, type: 'invalid_request_error'}});
	if (req.method === 'DELETE') {
		videoJobs.delete(id);
		return sendJson(res, 200, {id, object: 'video.deleted', deleted: true});
	}
	if (rest === 'content') {
		res.writeHead(200, {'content-type': 'video/mp4'});
		return res.end(Buffer.from('mock video'));
	}
	kept.reads += 1;
	if (kept.reads < 2) return sendJson(res, 200, {...kept.job, status: 'in_progress', progress: 50});
	if (kept.fails) return sendJson(res, 200, {...kept.job, status: 'failed', error: {code: 'mock_failure', message: 'mock: the job failed'}});
	return sendJson(res, 200, {...kept.job, status: 'completed', progress: 100});
}

// An OpenAI server that keeps responses and conversations; a background response finishes with its second read.
const keptObjects = new Map();
async function stored(req, res, path) {
	if (path === '/v1/models') return sendJson(res, 200, {object: 'list', data: [{id: 'mock-stored', object: 'model', created: 0, owned_by: 'mock'}]});
	const usage = {input_tokens: 100, input_tokens_details: {cached_tokens: 0}, output_tokens: 50, output_tokens_details: {reasoning_tokens: 0}, total_tokens: 150};
	const output = [{type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{type: 'output_text', text: 'pong', annotations: []}]}];
	if (req.method === 'POST' && path === '/v1/responses') {
		const body = await readBody(req);
		const response = {id: `resp_mock_${Date.now()}`, object: 'response', created_at: 0, model: body.model, status: 'completed', output, usage};
		keptObjects.set(response.id, {value: response, reads: body.background ? 2 : 0});
		return sendJson(res, 200, body.background ? {...response, status: 'queued', output: [], usage: null} : response);
	}
	if (req.method === 'POST' && path === '/v1/conversations') {
		const conversation = {id: `conv_mock_${Date.now()}`, object: 'conversation', created_at: 0, metadata: (await readBody(req)).metadata ?? {}};
		keptObjects.set(conversation.id, {value: conversation, reads: 0});
		return sendJson(res, 200, conversation);
	}
	const [, , id, rest] = path.slice(1).split('/');
	const kept = keptObjects.get(id);
	if (!kept) return sendJson(res, 404, {error: {message: `mock: no object ${id}`, type: 'invalid_request_error'}});
	if (req.method === 'DELETE') {
		keptObjects.delete(id);
		return sendJson(res, 200, {id, deleted: true});
	}
	if (rest === 'input_items') return sendJson(res, 200, {object: 'list', data: [{type: 'message', role: 'user'}], has_more: false});
	kept.reads = Math.max(0, kept.reads - 1);
	return sendJson(res, 200, kept.reads > 0 ? {...kept.value, status: 'in_progress', output: [], usage: null} : kept.value);
}

// A System One server: every question about a state that contains BLOCKME is answered with a match.
function systemOneAnswer(question, flagged) {
	if (question.type === 'choice') {
		const options = Object.keys(question.criteria ?? {});
		const choice = flagged ? (options.find(option => option !== 'none') ?? options[0]) : (options.includes('none') ? 'none' : options[0]);
		return {type: 'choice', choice, confidence: 0.95, probabilities: Object.fromEntries(options.map(option => [option, option === choice ? 0.95 : 0.05 / Math.max(options.length - 1, 1)]))};
	}
	return {type: 'noul', noul: flagged ? 0.95 : 0.05};
}

async function systemOne(req, res, path) {
	if (req.method === 'GET' && path === '/v1/models') {
		return sendJson(res, 200, {models: SYSTEM_ONE_MODELS.map(name => ({name, description: 'mock System One model', release_date: '2026-01-01'}))});
	}
	if (req.method !== 'POST' || path !== '/v1/systemone') return sendJson(res, 404, {detail: `mock: no System One route for ${req.method} ${path}`});
	const body = await readBody(req);
	if (!SYSTEM_ONE_MODELS.includes(body.model)) return sendJson(res, 400, {detail: `mock: unexpected model ${body.model}`});
	const flagged = JSON.stringify(body.state).includes('BLOCKME');
	const answers = Object.fromEntries(Object.entries(body.questions ?? {}).map(([key, question]) => [key, systemOneAnswer(question, flagged)]));
	return sendJson(res, 200, {model: body.model, answers, usage: {input_tokens: MEDIA_USAGE.systemOneTokens}});
}

async function streamCompletion(req, res, body, model) {
	res.writeHead(200, {'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive'});
	const id = `chatcmpl-mock-${Date.now()}`;
	const created = Math.floor(Date.now() / 1000);
	const chunk = (delta, finish_reason = null) => ({id, object: 'chat.completion.chunk', created, model, choices: [{index: 0, delta, finish_reason}]});
	const send = value => res.write(`data: ${JSON.stringify(value)}\n\n`);

	let closed = false;
	req.on('close', () => (closed = true));

	send(chunk({role: 'assistant', content: ''}));
	const agents = agentCalls(body);
	if (agents) {
		send(chunk({tool_calls: agents}));
		send(chunk({}, 'tool_calls'));
		send({id, object: 'chat.completion.chunk', created, model, choices: [], usage: usage()});
		res.write('data: [DONE]\n\n');
		return res.end();
	}
	if (body.messages?.at(-1)?.role === 'user' && lastUserText(body).includes('FAIL_SECOND_STEP')) {
		send(chunk({content: 'Partial answer before the failure.'}));
		send(chunk({tool_calls: [{index: 0, id: 'call_fail', type: 'function', function: {name: 'fail_next', arguments: '{}'}}]}));
		send(chunk({}, 'tool_calls'));
		send({id, object: 'chat.completion.chunk', created, model, choices: [], usage: usage()});
		res.write('data: [DONE]\n\n');
		return res.end();
	}
	const callsWord = (body.messages ?? []).at(-1)?.role === 'user' && officeCall(body);
	if (callsWord || wantsKnowledge(body)) {
		const call = callsWord
			? {index: 0, id: `call_office_${created}`, type: 'function', function: callsWord}
			: {index: 0, id: 'call_knowledge', type: 'function', function: {name: 'knowledge_search', arguments: JSON.stringify({query: lastUserText(body)})}};
		send(chunk({tool_calls: [call]}));
		send(chunk({}, 'tool_calls'));
		send({id, object: 'chat.completion.chunk', created, model, choices: [], usage: usage()});
		res.write('data: [DONE]\n\n');
		return res.end();
	}
	if (lastUserText(body).includes('THINK_FIRST')) send(chunk({reasoning_content: 'Mock thought about the question.'}));
	if (lastUserText(body).includes('THINK_IN_STEPS')) {
		for (let i = 1; i <= 12 && !closed; i++) {
			send(chunk({reasoning_content: `Step ${i}. `}));
			await sleep(250);
		}
	}
	const words = replyFor(body).split(' ');
	const delay = model === 'mock-slow' ? 400 : drawsSvg(body) ? 250 : 5;
	for (const [index, word] of words.entries()) {
		if (closed) return;
		await sleep(delay);
		send(chunk({content: index === 0 ? word : ` ${word}`}));
	}
	if (model === 'mock-slow') {
		for (let i = 0; i < 50 && !closed; i++) {
			await sleep(400);
			send(chunk({content: ' …'}));
		}
	}
	send(chunk({}, 'stop'));
	send({id, object: 'chat.completion.chunk', created, model, choices: [], usage: usage()});
	res.write('data: [DONE]\n\n');
	res.end();
}

const localMcpSessions = new Set();

async function localMcp(req, res) {
	const cors = {'access-control-allow-origin': req.headers.origin ?? '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-expose-headers': 'mcp-session-id'};
	if (req.method === 'OPTIONS') {
		res.writeHead(204, cors);
		return res.end();
	}
	const body = await readBody(req);
	const reply = (status, value, headers = {}) => {
		res.writeHead(status, {...cors, 'content-type': 'application/json', ...headers});
		res.end(value === undefined ? '' : JSON.stringify(value));
	};
	if (body.method === 'initialize') {
		const session = crypto.randomUUID();
		localMcpSessions.add(session);
		return reply(200, {jsonrpc: '2.0', id: body.id, result: {protocolVersion: '2025-06-18', capabilities: {tools: {}}, serverInfo: {name: 'mock-local', version: '1'}}}, {'mcp-session-id': session});
	}
	if (!localMcpSessions.has(req.headers['mcp-session-id'])) return reply(400, {jsonrpc: '2.0', id: body.id ?? null, error: {code: -32000, message: 'no session'}});
	if (body.method === 'notifications/initialized') return reply(202);
	if (body.method === 'tools/list') return reply(200, {jsonrpc: '2.0', id: body.id, result: {tools: [{name: 'local_echo', description: 'Echoes its input', inputSchema: {type: 'object', properties: {text: {type: 'string'}}}}]}});
	if (body.method === 'tools/call') return reply(200, {jsonrpc: '2.0', id: body.id, result: {content: [{type: 'text', text: `echo: ${body.params?.arguments?.text ?? ''}`}]}});
	return reply(200, {jsonrpc: '2.0', id: body.id, error: {code: -32601, message: 'unknown method'}});
}

const server = http.createServer(async (req, res) => {
	const url = new URL(req.url, `http://localhost:${port}`);
	if (req.method === 'GET' && url.pathname === '/health') return sendJson(res, 200, {ok: true});
	if (url.pathname === '/local-mcp') return localMcp(req, res);
	if (url.pathname.startsWith('/qdrant/')) return qdrant(req, res, url.pathname.slice('/qdrant'.length));

	if (req.headers.authorization !== 'Bearer mock-key' && req.headers['x-goog-api-key'] !== 'mock-key') {
		return sendJson(res, 401, {error: {message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key'}});
	}

	if (url.pathname.startsWith('/systemone/')) {
		try {
			return await systemOne(req, res, url.pathname.slice('/systemone'.length));
		} catch {
			return sendJson(res, 400, {detail: 'mock: invalid request body'});
		}
	}

	if (url.pathname.startsWith('/video/')) return video(req, res, url.pathname.slice('/video'.length));
	if (url.pathname.startsWith('/stored/')) return stored(req, res, url.pathname.slice('/stored'.length));

	// An OpenAI server that only counts: every request has as many tokens as its body has fields.
	if (url.pathname === '/counting/v1/models') return sendJson(res, 200, {object: 'list', data: [{id: 'mock-count', object: 'model', created: 0, owned_by: 'mock'}]});
	if (url.pathname === '/counting/v1/responses/input_tokens') return sendJson(res, 200, {object: 'response.input_tokens', input_tokens: Object.keys(await readBody(req)).length});

	// Lists the media models but fails every request, for gateway model fallback.
	if (url.pathname.startsWith('/media-down/')) {
		if (req.method === 'GET' && url.pathname === '/media-down/v1/models') return media(req, res, '/v1/models');
		return sendJson(res, 503, {error: {message: 'mock: upstream down', type: 'server_error'}});
	}

	if (url.pathname.startsWith('/media/')) {
		try {
			return await media(req, res, url.pathname.slice('/media'.length));
		} catch {
			return sendJson(res, 400, {error: {message: 'mock: invalid request body', type: 'invalid_request_error'}});
		}
	}

	if (url.pathname.startsWith('/painters/')) {
		try {
			return await painters(req, res, url);
		} catch {
			return sendJson(res, 400, {error: {message: 'mock: invalid request body', type: 'invalid_request_error'}});
		}
	}

	if (url.pathname.startsWith('/studio/')) {
		try {
			return await studio(req, res, url.pathname.slice('/studio'.length));
		} catch {
			return sendJson(res, 400, {error: {message: 'mock: invalid request body', type: 'invalid_request_error'}});
		}
	}

	if (req.method === 'GET' && url.pathname === '/chonk/v1/models') {
		return sendJson(res, 200, {object: 'list', data: CHONK_MODELS.map(id => ({id, object: 'model', created: 0, owned_by: 'mock'}))});
	}
	if (url.pathname.startsWith('/chonk/')) url.pathname = url.pathname.slice('/chonk'.length);

	if (req.method === 'GET' && url.pathname === '/bulk/v1/models') {
		return sendJson(res, 200, {object: 'list', data: BULK_MODELS.map(id => ({id, object: 'model', created: 0, owned_by: 'mock'}))});
	}

	if (req.method === 'GET' && url.pathname === '/v1/models') {
		const extended = url.searchParams.get('extended') === 'true' ? CORTECS_DETAILS : {};
		return sendJson(res, 200, {object: 'list', data: MODELS.map(id => ({id, object: 'model', created: 0, owned_by: 'mock', ...extended}))});
	}

	if (req.method === 'GET' && url.pathname === '/v1/providers') {
		return sendJson(res, 200, {
			data: [
				{name: 'Azure', slug: 'azure', headquarters: 'US', datacenters: ['US', 'SE']},
				{name: 'Mistral', slug: 'mistral', headquarters: 'FR', datacenters: ['FR']},
				{name: 'Together', slug: 'together', headquarters: 'US', datacenters: ['US']},
			],
		});
	}

	if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
		let body;
		try {
			body = await readBody(req);
		} catch {
			return sendJson(res, 400, {error: {message: 'invalid json', type: 'invalid_request_error'}});
		}
		const model = body.model ?? 'mock-chat';
		if (typeof body.temperature === 'number' && (body.temperature < 0 || body.temperature > 2)) {
			return sendJson(res, 400, {error: {message: `Invalid 'temperature': decimal above maximum value. Expected a value <= 2, but got ${body.temperature} instead.`, type: 'invalid_request_error', param: 'temperature'}});
		}
		if ((body.messages ?? []).some(message => message.tool_call_id === 'call_fail') && lastUserText(body).includes('FAIL_SECOND_STEP')) {
			return sendJson(res, 400, {error: {message: 'mock: second step failed', type: 'invalid_request_error'}});
		}
		if (model === 'mock-error') {
			return sendJson(res, 500, {error: {message: 'mock upstream failure', type: 'server_error'}});
		}
		if (body.stream) return streamCompletion(req, res, body, model);
		return sendJson(res, 200, {
			id: `chatcmpl-mock-${Date.now()}`,
			object: 'chat.completion',
			created: Math.floor(Date.now() / 1000),
			model,
			choices: [{index: 0, message: {role: 'assistant', content: replyFor(body)}, finish_reason: 'stop'}],
			usage: usage(),
		});
	}

	sendJson(res, 404, {error: {message: `mock: no route for ${req.method} ${url.pathname}`}});
});

server.listen(port, '127.0.0.1', () => console.log(`[mock-llm] listening on http://127.0.0.1:${port}`));
