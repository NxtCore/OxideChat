import {computed} from '../lib/vue';
import {BookOpen, Bot, Globe, Sparkles} from '../lib/icons';
import {useMainStore} from '../stores';

/** Name of the builtin tool row that turns knowledge search on; the model calls it under this name. */
export const KNOWLEDGE_TOOL_NAME = 'knowledge_search';

/** Name of the builtin tool row that lets chat models start subagents; the runner offers `spawn_agent` and friends while it is on. */
export const AGENTS_TOOL_NAME = 'agents';

export function useBuiltinToolTemplates() {
	const store = useMainStore();

	return computed(() => [
		{
			name: 'websearch',
			display_name: store.getTranslation('settings.tools.websearch.display_name'),
			description: store.getTranslation('settings.tools.websearch.description'),
			source_kind: 'BUILTIN',
			icon: Globe,
			source_config: {builtin_id: 'websearch'},
			functions: [
				{
					name: 'websearch',
					description: 'Search web for current information',
					input_schema: {
						type: 'object',
						properties: {
							query: {type: 'string', description: 'Search query'},
							num_results: {type: 'integer', description: 'Number of results (1-20)', default: 10},
						},
						required: ['query'],
					},
				},
				{
					name: 'crawl',
					description: 'Crawl a single website content',
					input_schema: {
						type: 'object',
						properties: {
							url: {type: 'string', description: 'URL to crawl'},
						},
						required: ['url'],
					},
				},
			],
			settings_schema: {
				type: 'object',
				required: ['api_key', 'provider'],
				properties: {
					api_key: {
						type: 'string',
						title: store.getTranslation('settings.tools.websearch.api_key'),
						secret: true,
						description: store.getTranslation('settings.tools.websearch.api_key_description'),
					},
					provider: {
						type: 'string',
						title: store.getTranslation('settings.tools.websearch.provider'),
						enum: ['staan', 'exa', 'tavily'],
						description: store.getTranslation('settings.tools.websearch.provider_description'),
					},
					region: {
						type: 'string',
						title: store.getTranslation('settings.tools.websearch.region'),
						enum: ['global', 'eu'],
						description: store.getTranslation('settings.tools.websearch.region_description'),
						visible_when: {provider: 'exa'},
					},
				},
			},
		},
		{
			name: 'imagegen',
			display_name: store.getTranslation('settings.tools.imagegen.display_name'),
			description: store.getTranslation('settings.tools.imagegen.description'),
			source_kind: 'BUILTIN',
			icon: Sparkles,
			source_config: {builtin_id: 'imagegen'},
			functions: [
				{
					name: 'generate',
					description: store.getTranslation('settings.tools.imagegen.generate.description'),
					input_schema: {
						type: 'object',
						properties: {
							prompt: {type: 'string', description: store.getTranslation('settings.tools.imagegen.generate.prompt')},
							size: {
								type: 'string',
								description: store.getTranslation('settings.tools.imagegen.generate.size'),
								enum: ['1024x1024', '1792x1024', '1024x1792', '512x512', '256x256'],
								default: '1024x1024',
							},
							quality: {
								type: 'string',
								description: store.getTranslation('settings.tools.imagegen.generate.quality'),
								enum: ['auto', 'low', 'medium', 'high'],
								default: 'auto',
							},
						},
						required: ['prompt'],
					},
				},
				{
					name: 'edit',
					description: store.getTranslation('settings.tools.imagegen.edit.description'),
					input_schema: {
						type: 'object',
						properties: {
							image_id: {type: 'string', description: store.getTranslation('settings.tools.imagegen.edit.image_id')},
							image_url: {type: 'string', description: store.getTranslation('settings.tools.imagegen.edit.image_url')},
							prompt: {type: 'string', description: store.getTranslation('settings.tools.imagegen.edit.prompt')},
						},
						required: ['prompt'],
					},
				},
			],
			settings_schema: {
				type: 'object',
				required: ['image_model_id'],
				properties: {
					image_model_id: {
						type: 'string',
						title: store.getTranslation('settings.tools.image_model_title'),
						format: 'model-picker',
						description: store.getTranslation('settings.tools.imagegen.settings.description'),
					},
				},
			},
		},
		{
			name: AGENTS_TOOL_NAME,
			display_name: store.getTranslation('settings.tools.agents.display_name'),
			description: store.getTranslation('settings.tools.agents.description'),
			source_kind: 'BUILTIN',
			icon: Bot,
			source_config: {builtin_id: 'agents'},
			can_test: false,
			functions: [
				{
					name: 'spawn_agent',
					description: store.getTranslation('settings.tools.agents.spawn'),
					input_schema: {type: 'object', properties: {task: {type: 'string'}}, required: ['task']},
				},
			],
			settings_schema: null,
		},
		{
			name: KNOWLEDGE_TOOL_NAME,
			display_name: store.getTranslation('settings.tools.knowledge.display_name'),
			description: store.getTranslation('settings.tools.knowledge.description'),
			source_kind: 'BUILTIN',
			icon: BookOpen,
			source_config: {builtin_id: 'knowledge'},
			can_test: false,
			functions: [
				{
					name: KNOWLEDGE_TOOL_NAME,
					description: store.getTranslation('settings.tools.knowledge.description'),
					input_schema: {
						type: 'object',
						properties: {
							query: {type: 'string', description: store.getTranslation('settings.tools.knowledge.query')},
							knowledge_base: {type: 'string', description: store.getTranslation('settings.tools.knowledge.knowledge_base')},
						},
						required: ['query'],
					},
				},
			],
			settings_schema: null,
		},
	]);
}
