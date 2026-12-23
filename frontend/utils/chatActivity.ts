import type {Component} from 'vue';
import type {RenderedMarkdownBlock} from '~/composables/useMarkdown';
import type {ChatMessageToolCall, ModelList, SubagentStatus} from '~/types/chat';

export type ActivityState = 'running' | 'done' | 'failed' | 'stopped';

export type KnowledgeSource = {n: number; title: string; section: string | null; url: string | null; text: string; page: number | null};

export type TurnBlock<T> = {steps: T[]} | {part: T};

/**
 * Splits an answer into runs of work and the parts to read. Text before another step belongs to the work, text after the
 * last step is the answer. Parts that must stay visible (images, interactive cards) always end a run, and so does text
 * before a `result`: what was written while a subagent still worked was meant to be read. A turn that `ended` on a step,
 * because it failed or was stopped, keeps its last text visible, since no answer follows.
 */
export function groupTurn<T>(parts: T[], roleOf: (part: T) => 'step' | 'result' | 'text' | 'content', ended: boolean): TurnBlock<T>[] {
	const lastText = ended && parts.length && roleOf(parts.at(-1)!) === 'step' ? parts.findLast(part => roleOf(part) === 'text') : undefined;
	const blocks: TurnBlock<T>[] = [];
	let run: T[] = [];
	let texts: T[] = [];
	const flush = () => {
		if (run.length) blocks.push({steps: run});
		blocks.push(...texts.map(part => ({part})));
		run = [];
		texts = [];
	};
	for (const part of parts) {
		const role = part === lastText ? 'content' : roleOf(part);
		if (role === 'result' && texts.length) flush();
		if (role === 'step' || role === 'result') {
			run.push(...texts, part);
			texts = [];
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

/** `query_usage` or `github__search-issues` as `Query usage` and `Search issues`. */
export function toolLabel(name: string): string {
	const words = (name.split('__').pop() || name).replace(/[_-]+/g, ' ').trim();
	return words.charAt(0).toUpperCase() + words.slice(1);
}

const TELLING_ARGUMENTS = ['query', 'q', 'url', 'path', 'file', 'filename', 'command', 'prompt', 'name', 'title', 'id'];

/** The argument that says most about a call, for the one line a step gets. */
export function toolTarget(args: unknown): string {
	const input = parseJson(args);
	if (!input || typeof input !== 'object') return '';
	const key = TELLING_ARGUMENTS.find(name => typeof input[name] === 'string' && input[name]);
	const value = key ? input[key] : Object.values(input).find(entry => typeof entry === 'string' && entry);
	return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** The first sentence of a thought without its Markdown. */
export function thoughtExcerpt(text: string): string {
	const plain = text.replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim();
	return plain.match(/^.{12,}?[.!?](?=\s|$)/)?.[0] ?? plain;
}

/** A subagent this answer started, one that reported back from an earlier answer, or any other step. */
export const stepTestId = (step: ActivityStep) => (step.kind !== 'agent' ? 'activity-step' : step.tool ? 'subagent-card' : 'subagent-result');

export function toolState(tool: Pick<ChatMessageToolCall, 'output' | 'error' | 'execution_ms'>, live: boolean): ActivityState {
	if (tool.error) return 'failed';
	if (tool.output || tool.execution_ms != null) return 'done';
	return live ? 'running' : 'stopped';
}

export function formatDuration(ms: number): string {
	if (ms < 950) return `${Math.max(0.1, ms / 1000).toFixed(1)}s`;
	const seconds = Math.round(ms / 1000);
	return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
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

/** The image a tool answered with, as an address that can be shown. */
export function toolImage(output: unknown): string | null {
	const result = parseJson(output);
	if (!result || typeof result !== 'object') return null;
	if (typeof result.image_id === 'string' && FILE_ID.test(result.image_id)) return `/api/v1/files/${result.image_id}`;
	const named = [result.image_url, result.image_reference].find(url => typeof url === 'string' && /^(data:image\/|https?:\/\/|\/)/.test(url));
	if (named) return named;
	const url = typeof result.url === 'string' ? result.url : '';
	return url.startsWith('data:image/') || IMAGE_FILE.test(url.split('?')[0]!) ? url : null;
}

type Rendered = {html?: string; blocks?: RenderedMarkdownBlock[]};

/** A step as it stands in the message. */
export type RawStep =
	| ({kind: 'thought' | 'note'; key: string; text: string} & Rendered)
	| {kind: 'tool'; key: string; tool: ChatMessageToolCall}
	| {kind: 'agent'; key: string; tool: ChatMessageToolCall; savedResult: {status: SubagentStatus; result: string} | null}
	| {kind: 'agent_result'; key: string; agentId: string; agent: string; status: SubagentStatus; result: string};

export interface StepAgent {
	id: string | null;
	name: string;
	task: string;
	model?: ModelList;
	/** What it is doing right now, while this tab watches it. */
	activity: string | null;
	result: string | null;
}

/** A step ready to be shown, whatever the chat style. */
export interface ActivityStep {
	key: string;
	kind: 'thought' | 'note' | 'tool' | 'agent';
	state: ActivityState;
	/** How long it took, or how it ended when it did not finish. */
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
	/** Stays the same from the first streamed word to the saved answer. */
	id: string;
	steps: ActivityStep[];
	/** The turn is still working in this run. */
	live: boolean;
	/** What it does now while live, else how long it took or how many steps it had. */
	title: string;
	/** How many steps failed. */
	failed: number;
	elapsed: string | null;
}
