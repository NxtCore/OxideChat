import type {Protocol} from '~/types/generated/Protocol';
import type {ProviderKind} from '~/types/generated/ProviderKind';
import type {ProviderReportedCost} from '~/types/generated/ProviderReportedCost';
import type {ProviderResponse} from '~/types/generated/ProviderResponse';

/** A hosted API whose endpoints, models and prices are known, so only the key (and a region) is asked for. */
export interface HostedTemplate {
	kind: ProviderKind;
	name: string;
	icon: string;
	defaultBaseUrl: string;
	keyFormat?: string;
	defaultReportedCost?: ProviderReportedCost;
	defaultProtocols?: Protocol[];
	regions?: {key: string; baseUrl: string}[];
}

export const HOSTED_TEMPLATES: HostedTemplate[] = [
	{kind: 'OPENAI', name: 'OpenAI', icon: 'openai', defaultBaseUrl: 'https://api.openai.com', keyFormat: 'sk-proj-', defaultProtocols: ['chat']},
	{kind: 'ANTHROPIC', name: 'Anthropic', icon: 'anthropic', defaultBaseUrl: 'https://api.anthropic.com', keyFormat: 'sk-ant-'},
	{kind: 'GOOGLE', name: 'Google', icon: 'google', defaultBaseUrl: 'https://generativelanguage.googleapis.com', keyFormat: 'AIza'},
	{
		kind: 'MISTRAL',
		name: 'Mistral',
		icon: 'mistral',
		defaultBaseUrl: 'https://api.mistral.ai',
		defaultProtocols: ['chat'],
		regions: [
			{key: 'global', baseUrl: 'https://api.mistral.ai'},
			{key: 'eu', baseUrl: 'https://api.eu.mistral.ai'},
			{key: 'us', baseUrl: 'https://api.us.mistral.ai'},
		],
	},
	{kind: 'OPENROUTER', name: 'OpenRouter', icon: 'openrouter', defaultBaseUrl: 'https://openrouter.ai/api', keyFormat: 'sk-or-v1-', defaultProtocols: ['chat', 'messages']},
	{
		kind: 'CORTECS',
		name: 'Cortecs',
		icon: 'cortecs',
		defaultBaseUrl: 'https://api.cortecs.ai',
		defaultReportedCost: {unit: 'currency', currency: 'EUR', source: 'usage.cost', scale: '0.000001'},
		defaultProtocols: ['chat', 'messages'],
	},
];

function sameHost(first: string, second: string): boolean {
	try {
		return new URL(first).host === new URL(second).host;
	} catch {
		return false;
	}
}

/** The hosted template a saved provider was made from, judged by its kind and host. */
export function hostedTemplateOf(provider: Pick<ProviderResponse, 'kind' | 'base_url'>): HostedTemplate | undefined {
	return HOSTED_TEMPLATES.find(template => {
		if (template.kind !== provider.kind) return false;
		const urls = template.regions?.map(region => region.baseUrl) ?? [template.defaultBaseUrl];
		return urls.some(url => sameHost(url, provider.base_url));
	});
}

/** The host of a base URL, for showing where a provider lives. */
export function providerHost(baseUrl: string): string {
	try {
		const url = new URL(baseUrl);
		return url.host + url.pathname.replace(/\/+$/, '');
	} catch {
		return baseUrl;
	}
}
