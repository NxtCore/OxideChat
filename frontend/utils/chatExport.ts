import type {ChatMessage, ChatWithMessages} from '~/types/chat';

export type AssistantContentFormatter = (message: ChatMessage) => string;

export interface HighlightSegment {
	text: string;
	highlighted: boolean;
}

/**
 * Sanitizes a chat title or ID into a safe download filename stem.
 */
export function sanitizeFilename(raw: string | null | undefined, fallbackId: string): string {
	const cleaned = (raw ?? '')
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 60);
	return cleaned || `chat-${fallbackId}`;
}

/**
 * Formats a chat and its messages as an OxideChat JSON export string.
 */
export function formatChatAsJson(
	data: ChatWithMessages,
	formatAssistantContent?: AssistantContentFormatter,
	exportedAt: string = new Date().toISOString()
): string {
	const payload = {
		chat: data.chat,
		messages: data.messages.map(message =>
			message.role === 'assistant' && formatAssistantContent
				? {
						...message,
						content: formatAssistantContent(message),
					}
				: message
		),
		exported_at: exportedAt,
	};
	return JSON.stringify(payload, null, 2);
}

/**
 * Formats a chat and its messages as a clean Markdown document in chronological order.
 */
export function formatChatAsMarkdown(
	data: ChatWithMessages,
	formatAssistantContent?: AssistantContentFormatter,
	exportedAt: string = new Date().toISOString()
): string {
	const title = data.chat.title?.trim() || 'Untitled chat';
	const lines: string[] = [`# ${title}`, '', `_Exported at ${exportedAt}_`, ''];

	for (const message of data.messages) {
		const roleLabel = message.role === 'user' ? 'User' : message.role === 'assistant' ? 'Assistant' : 'System';
		const content = message.role === 'assistant' && formatAssistantContent ? formatAssistantContent(message) : message.content;

		lines.push(`## ${roleLabel}`, '');

		if (message.reasoning_content?.trim()) {
			lines.push('<details>', '<summary>Reasoning</summary>', '', message.reasoning_content.trim(), '', '</details>', '');
		}

		lines.push(content.trim(), '');
	}

	return lines.join('\n').trimEnd() + '\n';
}

/**
 * Splits text into plain and highlighted segments matching any whitespace-separated
 * query term (case-insensitive), safe for rendering with Vue text interpolation.
 */
export function splitHighlightSegments(text: string, query: string): HighlightSegment[] {
	if (!text) return [];
	const terms = Array.from(
		new Set(
			query
				.trim()
				.split(/\s+/)
				.map(t => t.replace(/^["'()]+|["'()]+$/g, ''))
				.filter(t => t.length >= 2)
		)
	);
	if (terms.length === 0) {
		return [{text, highlighted: false}];
	}

	const escaped = terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
	const pattern = new RegExp(`(${escaped.join('|')})`, 'gi');
	const parts = text.split(pattern).filter(p => p.length > 0);
	const lowerTerms = new Set(terms.map(t => t.toLowerCase()));

	return parts.map(part => ({
		text: part,
		highlighted: lowerTerms.has(part.toLowerCase()),
	}));
}
