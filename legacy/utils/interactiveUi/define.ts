export type UiGroup = 'layout' | 'data' | 'inputs' | 'actions' | 'study';

export interface MarkdownContext {
	props: Record<string, unknown>;
	state: Record<string, unknown>;
	children(): string;
	inline(): string;
	format(value: unknown): string;
}

/** One component the model may write: what the parser accepts, what the prompt teaches and how exports read it. Its view is `components/chat/interactive/ui/<name>.vue`. */
export interface UiComponentDef {
	name: string;
	pack: string;
	group: UiGroup;
	props: readonly string[];
	selfClosing?: boolean;
	prompt?: string;
	toMarkdown?: (ctx: MarkdownContext) => string;
}

export function defineUiComponent(def: UiComponentDef): UiComponentDef {
	return def;
}
