import type {Component} from 'vue';
import type {RenderedMarkdownBlock} from '~/composables/useMarkdown';
import type {ChatMessageToolCall, ModelList, SubagentStatus} from '~/types/chat';

export type ActivityState = 'running' | 'done' | 'failed' | 'stopped';

export type KnowledgeSource = {n: number; title: string; section: string | null; url: string | null; text: string; page: number | null};

export type TurnBlock<T> = {steps: T[]} | {part: T};

/**
 * Splits an answer into runs of work and the parts to read. Text between two steps belongs to the work, text after the
 * last step is the answer, and parts that must stay visible (images, interactive cards) always end a run.
 */
export function groupTurn<T>(parts: T[], roleOf: (part: T) => 'step' | 'text' | 'content'): TurnBlock<T>[] {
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
		const role = roleOf(part);
		if (role === 'step') {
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

export function toolState(tool: Pick<ChatMessageToolCall, 'output' | 'error'>, live: boolean): ActivityState {
	if (tool.error) return 'failed';
	if (tool.output) return 'done';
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

/** A step ready to be shown, whatever the design. */
export interface ActivityStep {
	key: string;
	kind: 'thought' | 'note' | 'tool' | 'agent';
	state: ActivityState;
	ms: number | null;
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
	/** What it does now while live, else how long it took. */
	title: string;
	failed: number;
	elapsed: string | null;
}
