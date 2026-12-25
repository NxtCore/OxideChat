import type {Protocol} from '~/types/generated/Protocol';
import type {ProviderKind} from '~/types/generated/ProviderKind';

export type CloudFieldKey = 'host' | 'route' | 'region' | 'project' | 'location' | 'workspace' | 'endpoint' | 'dns';

export interface CloudField {
	key: CloudFieldKey;
	placeholder?: string;
	initial?: string;
	options?: string[];
}

/** What a cloud template fills in on the provider form; every value stays editable afterwards. */
export interface CloudSetup {
	kind: ProviderKind;
	baseUrl: string;
	paths: Record<string, string>;
	chatProtocol: Protocol | null;
	vendor: string;
	googleAuth: boolean;
	awsRegion: string;
	fixedModels: boolean;
	region?: string;
}

export interface CloudTemplate {
	key: string;
	icon: string;
	name: string;
	preview?: boolean;
	fields: CloudField[];
	build: (values: Record<CloudFieldKey, string>) => CloudSetup;
}

const host = (value: string) => value.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
const segment = (value: string, fallback: string) => value.trim().toLowerCase() || fallback;

function vertexHost(location: string): string {
	if (location === 'global') return 'aiplatform.googleapis.com';
	if (location === 'eu' || location === 'us') return `aiplatform.${location}.rep.googleapis.com`;
	return `${location}-aiplatform.googleapis.com`;
}

function vertexRegion(location: string): string {
	const area = location.split('-')[0];
	if (area === 'global') return 'global';
	if (area === 'eu' || area === 'europe') return 'eu';
	if (area === 'asia' || area === 'australia') return 'apac';
	return 'us';
}

const base = (kind: ProviderKind, baseUrl: string, rest: Partial<CloudSetup> = {}): CloudSetup => ({
	kind,
	baseUrl,
	paths: {},
	chatProtocol: null,
	vendor: '',
	googleAuth: false,
	awsRegion: '',
	fixedModels: false,
	...rest,
});

/** Starting points for cloud providers, after Omniference's docs/vendor-profiles.md and docs/cloud-providers.md. */
export const CLOUD_TEMPLATES: CloudTemplate[] = [
	{
		key: 'azure',
		icon: 'azure',
		name: 'Azure',
		fields: [
			{key: 'host', placeholder: 'my-resource.openai.azure.com'},
			{key: 'route', options: ['responses', 'chat', 'claude'], initial: 'responses'},
		],
		build: ({host: resource, route}) => {
			const origin = `https://${host(resource) || 'my-resource.openai.azure.com'}`;
			if (route === 'claude') return base('ANTHROPIC', `${origin}/anthropic`, {fixedModels: true});
			return base(route === 'chat' ? 'OPENAI_COMPAT' : 'OPENAI', `${origin}/openai`, {fixedModels: true});
		},
	},
	{
		key: 'bedrock',
		icon: 'bedrock',
		name: 'Amazon Bedrock',
		fields: [
			{key: 'route', options: ['runtime', 'mantle'], initial: 'runtime'},
			{key: 'region', initial: 'eu-west-1'},
		],
		build: ({route, region}) => {
			const zone = segment(region, 'eu-west-1');
			if (route === 'runtime') return base('BEDROCK', `https://bedrock-runtime.${zone}.amazonaws.com`, {awsRegion: zone});
			return base('OPENAI_COMPAT', `https://bedrock-mantle.${zone}.api.aws`, {
				chatProtocol: 'messages',
				paths: {'/v1/messages': '/anthropic/v1/messages'},
				vendor: 'amazon-bedrock',
				fixedModels: true,
			});
		},
	},
	{
		key: 'vertex_claude',
		icon: 'vertexai',
		name: 'Vertex Claude',
		fields: [{key: 'project', placeholder: 'my-project'}, {key: 'location', initial: 'global'}],
		build: ({project, location}) => {
			const loc = segment(location, 'global');
			return base('ANTHROPIC', `https://${vertexHost(loc)}/v1/projects/${project.trim() || 'my-project'}/locations/${loc}`, {
				vendor: 'google-vertex',
				googleAuth: true,
				fixedModels: true,
				region: vertexRegion(loc),
			});
		},
	},
	{
		key: 'claude_workspace',
		icon: 'claude',
		name: 'Claude on Google Cloud',
		fields: [{key: 'project', placeholder: 'my-project'}, {key: 'workspace', placeholder: 'wrkspc_...'}],
		build: ({project, workspace}) =>
			base('ANTHROPIC', `https://claude.googleapis.com/v1/projects/${project.trim() || 'my-project'}/locations/global/workspaces/${workspace.trim() || 'wrkspc_'}/invoke`, {
				vendor: 'anthropic',
				googleAuth: true,
			}),
	},
	{
		key: 'vertex_gemini',
		icon: 'gemini',
		name: 'Vertex Gemini',
		preview: true,
		fields: [{key: 'project', placeholder: 'my-project'}],
		build: ({project}) =>
			base('GOOGLE', 'https://aiplatform.googleapis.com', {
				paths: {'/v1/interactions': `/v1/projects/${project.trim() || 'my-project'}/locations/global/interactions`},
				googleAuth: true,
				fixedModels: true,
			}),
	},
	{
		key: 'vertex_veo',
		icon: 'gemini',
		name: 'Vertex Veo',
		fields: [{key: 'project', placeholder: 'my-project'}, {key: 'location', initial: 'us-central1'}],
		build: ({project, location}) => {
			const loc = segment(location, 'us-central1');
			return base('GOOGLE', `https://${vertexHost(loc)}`, {
				paths: {'/v1/videos': `/v1/projects/${project.trim() || 'my-project'}/locations/${loc}/publishers/google/models`},
				vendor: 'google-vertex',
				googleAuth: true,
				fixedModels: true,
				region: vertexRegion(loc),
			});
		},
	},
	{
		key: 'vertex_open',
		icon: 'vertexai',
		name: 'Vertex open models',
		fields: [{key: 'project', placeholder: 'my-project'}, {key: 'location', initial: 'global'}],
		build: ({project, location}) => {
			const loc = segment(location, 'global');
			const origin = loc === 'global' ? 'https://aiplatform.googleapis.com' : `https://${loc}-aiplatform.googleapis.com`;
			return base('OPENAI_COMPAT', origin, {
				paths: {'/v1/chat/completions': `/v1/projects/${project.trim() || 'my-project'}/locations/${loc}/endpoints/openapi/chat/completions`},
				googleAuth: true,
				fixedModels: true,
			});
		},
	},
	{
		key: 'vertex_dedicated',
		icon: 'vertexai',
		name: 'Vertex deployment',
		fields: [
			{key: 'project', placeholder: 'my-project'},
			{key: 'region', placeholder: 'us-west1'},
			{key: 'endpoint', placeholder: '1234567890'},
			{key: 'dns', placeholder: '1234567890.us-west1-123456.prediction.vertexai.goog'},
		],
		build: ({project, region, endpoint, dns}) =>
			base('OPENAI_COMPAT', `https://${host(dns).toLowerCase() || 'endpoint.prediction.vertexai.goog'}`, {
				paths: {
					'/v1/chat/completions': `/v1beta1/projects/${project.trim() || 'my-project'}/locations/${segment(region, 'us-west1')}/endpoints/${endpoint.trim() || 'endpoint'}/chat/completions`,
				},
				googleAuth: true,
				fixedModels: true,
			}),
	},
];

/** Capabilities and modalities offered for fixed models; Omniference reads the same codes. */
export const FIXED_MODEL_CAPABILITIES = ['TOOLS', 'REASONING', 'EMBEDDINGS', 'RERANK', 'IMAGE_GENERATION', 'SPEECH_TO_TEXT', 'TEXT_TO_SPEECH', 'OCR', 'MODERATION', 'VIDEO_GENERATION', 'DECISION'];
export const FIXED_MODEL_INPUTS = ['TEXT', 'IMAGE', 'FILE', 'AUDIO', 'VIDEO'];
export const FIXED_MODEL_OUTPUTS = ['TEXT', 'IMAGE', 'AUDIO', 'EMBEDDINGS'];
