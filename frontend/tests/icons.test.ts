import {expect, test} from 'nsh/test';
import {providerIconName} from '../stores/icons';

test('Cortecs models show their vendor, which their IDs do not name', () => {
	const vendors = {
		'claude-opus4-6': 'anthropic',
		'gpt-oss-120b:latest': 'openai',
		'gemini-3.8-flash-tts': 'google',
		'qwen3guard-gen-8b': 'qwen',
		'mixtral-8x7B-instruct-v0.1': 'mistral',
		'llama-3.3-70b-instruct': 'meta',
		'glm-5.4': 'zai',
		'hy4.1-flash': 'tencent',
		'nvidia-nemotron-3-nano-30b-a3b': 'nvidia',
		'bge-multilingual-gemma2': 'baai',
		'faster-whisper-large-v3': 'openai',
		'kolibri-1': 'cortecs',
	};
	for (const [model, icon] of Object.entries(vendors)) expect([model, providerIconName('Cortecs', `cortecs/${model}`)]).toEqual([model, icon]);
	expect(providerIconName('Cortecs')).toBe('cortecs');
});

test('a vendor in the model ID wins, and other providers keep their own icon', () => {
	expect(providerIconName('OpenRouter', 'openrouter/anthropic/claude-opus-4.6')).toBe('anthropic');
	expect(providerIconName('OpenRouter', 'openrouter/nvidia/llama-3.1-nemotron')).toBe('nvidia');
	expect(providerIconName('OpenRouter', 'openrouter/deepgram/nova-3')).toBe('openrouter');
	expect(providerIconName('OpenRouter', 'openrouter/auto')).toBe('openrouter');
	expect(providerIconName('Mistral', 'mistral/claude-test')).toBe('mistral');
});
