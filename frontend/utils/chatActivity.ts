import type {Component} from '../lib/vue';
import type {RenderedMarkdownBlock} from '../composables/useMarkdown';
import type {ChatMessageToolCall, ModelList, SubagentStatus} from '../../legacy/types/chat';
import {fileUrl} from '../composables/api/files';
import {parseJson, type ActivityState} from '../../legacy/utils/chatActivityShared';

export * from '../../legacy/utils/chatActivityShared';

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|bmp)$/i;
const FILE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function toolImage(output: unknown): string | null {
	const result = parseJson(output);
	if (!result || typeof result !== 'object') return null;
	if (typeof result.image_id === 'string' && FILE_ID.test(result.image_id)) return fileUrl(result.image_id);
	const named = [result.image_url, result.image_reference].find(url => typeof url === 'string' && /^(data:image\/|https?:\/\/|\/)/.test(url));
	if (named) return named;
	const url = typeof result.url === 'string' ? result.url : '';
	return url.startsWith('data:image/') || IMAGE_FILE.test(url.split('?')[0]!) ? url : null;
}

type Rendered = {html?: string; blocks?: RenderedMarkdownBlock[]};

export type RawStep =
	| ({kind: 'thought' | 'note'; key: string; text: string} & Rendered)
	| {kind: 'tool'; key: string; tool: ChatMessageToolCall}
	| {kind: 'agent'; key: string; tool: ChatMessageToolCall; agentId: string | null; savedResult: {status: SubagentStatus; result: string} | null}
	| {kind: 'agent_result'; key: string; agentId: string; agent: string; status: SubagentStatus; result: string};

export interface StepAgent {
	id: string | null;
	name: string;
	task: string;
	model?: ModelList;
	activity: string | null;
	result: string | null;
}

export interface ActivityStep {
	key: string;
	kind: 'thought' | 'note' | 'tool' | 'agent';
	state: ActivityState;
	status: string;
	title: string;
	detail: string;
	icon: Component;
	html?: string;
	blocks?: RenderedMarkdownBlock[];
	tool?: ChatMessageToolCall;
	agent?: StepAgent;
}

export interface ActivityProps {
	id: string;
	steps: ActivityStep[];
	live: boolean;
	title: string;
	failed: number;
	elapsed: string | null;
}

export const stepTestId = (step: ActivityStep) => (step.kind !== 'agent' ? 'activity-step' : step.tool ? 'subagent-card' : 'subagent-result');
