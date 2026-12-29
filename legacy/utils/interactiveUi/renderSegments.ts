import {splitInteractiveSegments, type ContentSegment, type UiNode} from './parser';

export type RenderedSegment<Block> =
	| {key: string; type: 'markdown'; html?: string; blocks?: Block[]}
	| {key: string; type: 'ui'; nodes: UiNode[]};

export function createSegmentRenderer<Block>(
	renderComplete: (text: string) => string,
	renderLive: (text: string, key: string) => Block[],
	revision: () => number
) {
	const completed = new Map<string, {text: string; version: number; segments: ContentSegment[]; rendered: RenderedSegment<Block>[]}>();
	return (text: string, streaming: boolean, prefix: string): RenderedSegment<Block>[] => {
		const version = revision();
		const cached = streaming ? undefined : completed.get(prefix);
		if (cached?.text === text && cached.version === version) return cached.rendered;
		const segments = cached?.text === text ? cached.segments : splitInteractiveSegments(text, streaming);
		const rendered = segments.map((segment): RenderedSegment<Block> => {
			if (segment.type === 'ui') return {key: `${prefix}-ui-${segment.index}`, type: 'ui', nodes: segment.nodes};
			const key = `${prefix}-md-${segment.index}`;
			return streaming
				? {key, type: 'markdown', blocks: renderLive(segment.content, key)}
				: {key, type: 'markdown', html: renderComplete(segment.content)};
		});
		if (!streaming) completed.set(prefix, {text, version, segments, rendered});
		return rendered;
	};
}
