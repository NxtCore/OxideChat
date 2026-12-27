import type {Component} from '../lib/vue';
import type {RenderedMarkdownBlock} from '../composables/useMarkdown';
import type {ChatMessageToolCall, ModelList, SubagentStatus} from '../../frontend/types/chat';
import {fileUrl} from '../composables/api/files';
import {formatElapsed} from '../../frontend/utils/subagents';

export type ActivityState = 'running' | 'done' | 'failed' | 'stopped';

export type KnowledgeSource = {n: number; title: string; section: string | null; url: string | null; text: string; page: number | null};

export type TurnBlock<T> = {steps: T[]} | {part: T};

export function groupTurn<T>(parts: T[], roleOf: (part: T) => 'step' | 'agent' | 'result' | 'text' | 'content', ended: boolean): TurnBlock<T>[] {
	const finalRole = parts.length ? roleOf(parts.at(-1)!) : null;
	const lastText = ended && (finalRole === 'step' || finalRole === 'agent' || finalRole === 'result') ? parts.findLast(part => roleOf(part) === 'text') : undefined;
	const blocks: TurnBlock<T>[] = [];
	let run: T[] = [];
	let texts: T[] = [];
	let openAgents = 0;
	const flush = () => {
		if (run.length) blocks.push({steps: run});
		blocks.push(...texts.map(part => ({part})));
		run = [];
		texts = [];
	};
	for (const part of parts) {
		let role = part === lastText ? 'content' : roleOf(part);
		if (role === 'text' && openAgents > 0) role = 'content';
		if (role === 'result' && texts.length) flush();
		if (role === 'step' || role === 'agent' || role === 'result') {
			if (!run.length) flush();
			run.push(...texts, part);
			texts = [];
			if (role === 'agent') openAgents++;
			if (role === 'result') openAgents = Math.max(0, openAgents - 1);
		} else if (role === 'text') {
			texts.push(part);
		} else {
			flush();
			blocks.push({part});
		}
	}
	flush();
	return blocks;
}

export function parseJson(value: unknown): any {
	if (typeof value !== 'string') return value ?? null;
	try {
		return JSON.parse(value);
	} catch {
		return null;
	}
}

export function toolLabel(name: string): string {
	const words = (name.split('__').pop() || name).replace(/[_-]+/g, ' ').trim();
	return words.charAt(0).toUpperCase() + words.slice(1);
}

const TELLING_ARGUMENTS = ['query', 'q', 'url', 'path', 'file', 'filename', 'command', 'prompt', 'name', 'title', 'id'];

export function toolTarget(args: unknown): string {
	const input = parseJson(args);
	if (!input || typeof input !== 'object') return '';
	const key = TELLING_ARGUMENTS.find(name => typeof input[name] === 'string' && input[name]);
	const value = key ? input[key] : Object.values(input).find(entry => typeof entry === 'string' && entry);
	return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

export function thoughtExcerpt(text: string): string {
	const plain = text
		.replace(/[*_`#>]+/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	return plain.match(/^.{12,}?[.!?](?=\s|$)/)?.[0] ?? plain;
}

export const stepTestId = (step: ActivityStep) => (step.kind !== 'agent' ? 'activity-step' : step.tool ? 'subagent-card' : 'subagent-result');

export function toolState(tool: Pick<ChatMessageToolCall, 'output' | 'error' | 'execution_ms'>, live: boolean): ActivityState {
	if (tool.error) return 'failed';
	if (tool.output || tool.execution_ms != null) return 'done';
	return live ? 'running' : 'stopped';
}

export function formatDuration(ms: number): string {
	if (ms < 950) return `${Math.max(0.1, ms / 1000).toFixed(1)}s`;
	return formatElapsed(0, ms);
}

export function knowledgeSources(tool: Pick<ChatMessageToolCall, 'tool_name' | 'output'>): KnowledgeSource[] {
	if (tool.tool_name !== 'knowledge_search') return [];
	const sources = parseJson(tool.output)?.sources;
	if (!Array.isArray(sources)) return [];
	const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
	return sources
		.filter((source: unknown): source is Record<string, unknown> => typeof source === 'object' && source !== null)
		.map((source, index) => {
			const url = text(source.url);
			return {
				n: typeof source.n === 'number' ? source.n : index + 1,
				title: text(source.title) ?? text(source.knowledge_base) ?? '',
				section: text(source.section),
				url: url && /^https?:\/\//i.test(url) ? url : null,
				text: text(source.text) ?? '',
				page: typeof source.page === 'number' ? source.page : null,
			};
		});
}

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

export function isSoleThought(steps: {kind: string}[]): boolean {
	return steps.length === 1 && steps[0]?.kind === 'thought';
}
