import type {ChatMessage} from '../../../frontend/types/chat';
import type {InteractiveUiSettings} from '../../../frontend/types/generated/InteractiveUiSettings';
import {collectInitialState, resolveProps, splitInteractiveSegments, type UiElementNode, type UiNode} from './parser';
import {evaluateExpression} from '../../../frontend/utils/interactiveUi/sandbox';
import {uiComponent} from './schema';
import {formatValue, type Translate} from '../../../frontend/utils/interactiveUi/values';

type Format = (value: unknown) => string;

export function canRenderInteractiveUi(message: ChatMessage, scope?: InteractiveUiSettings | null): boolean {
	const provider = message.request_settings?.interactive_ui_provider_id;
	if (!scope || !provider || !message.model_id || message.role !== 'assistant' || message.arena_round_id) return false;
	return scope.all_models || scope.provider_ids.includes(provider) || scope.model_ids.includes(message.routed_model?.id ?? message.model_id);
}

export function messageMarkdown(message: ChatMessage, scope: InteractiveUiSettings | null | undefined, t: Translate): string {
	return canRenderInteractiveUi(message, scope) ? interactiveUiToMarkdown(message.content, message.ui_state, t) : message.content;
}

function renderInlineChildren(nodes: UiNode[], state: Record<string, unknown>, format: Format): string {
	const parts: string[] = [];
	for (const node of nodes) {
		if (node.kind === 'text') {
			parts.push(node.text);
		} else if (node.kind === 'expr') {
			const res = evaluateExpression(node.source, state);
			if (res.ok && res.value != null) parts.push(format(res.value));
		} else {
			const rendered = elementToMarkdown(node, state, format);
			if (rendered) parts.push(rendered);
		}
	}
	return parts.join('').replace(/\s+/g, ' ').trim();
}

function elementToMarkdown(el: UiElementNode, state: Record<string, unknown>, format: Format): string {
	const children = () =>
		el.children
			.map(child => nodeToMarkdown(child, state, format))
			.map(s => s.trim())
			.filter(Boolean)
			.join('\n\n');
	const toMarkdown = uiComponent(el.tag)?.toMarkdown;
	if (!toMarkdown) return children();
	return toMarkdown({props: resolveProps(el.props, state), state, children, inline: () => renderInlineChildren(el.children, state, format), format});
}

function nodeToMarkdown(node: UiNode, state: Record<string, unknown>, format: Format): string {
	if (node.kind === 'text') return node.text.trim();
	if (node.kind === 'expr') {
		const res = evaluateExpression(node.source, state);
		return res.ok ? format(res.value) : '';
	}
	return elementToMarkdown(node, state, format);
}

export function interactiveUiToMarkdown(content: string, savedState?: Record<string, unknown> | null, t?: Translate): string {
	const format: Format = value => formatValue(value, t);
	if (!content) return '';
	const segments = splitInteractiveSegments(content, false);
	if (segments.every(seg => seg.type === 'markdown')) {
		return content;
	}

	const allUiNodes = segments.flatMap(seg => (seg.type === 'ui' ? seg.nodes : []));
	const state: Record<string, unknown> = {
		...collectInitialState(allUiNodes),
		...(savedState && typeof savedState === 'object' ? savedState : {}),
	};

	const out: string[] = [];
	for (const seg of segments) {
		if (seg.type === 'markdown') {
			out.push(seg.content.trim());
		} else {
			const rendered = seg.nodes
				.map(node => nodeToMarkdown(node, state, format))
				.map(s => s.trim())
				.filter(Boolean)
				.join('\n\n');
			if (rendered) out.push(rendered);
		}
	}
	return out.filter(Boolean).join('\n\n');
}
