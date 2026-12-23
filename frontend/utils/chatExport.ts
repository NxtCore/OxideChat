import type {ChatMessage, ChatWithMessages} from '~/types/chat';

export type AssistantContentFormatter = (message: ChatMessage) => string;

export type ExportTranslate = (key: string, args?: {[key: string]: any}) => string;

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
	t: ExportTranslate,
	formatAssistantContent?: AssistantContentFormatter,
	exportedAt: string = new Date().toISOString()
): string {
	const title = data.chat.title?.trim() || t('chat.export.untitled');
	const lines: string[] = [`# ${title}`, '', `_${t('chat.export.exported_at', {date: exportedAt})}_`, ''];

	for (const message of data.messages) {
		const roleLabel = t(`chat.export.role.${message.role}`);
		const content = message.role === 'assistant' && formatAssistantContent ? formatAssistantContent(message) : message.content;

		lines.push(`## ${roleLabel}`, '');

		if (message.reasoning_content?.trim()) {
			lines.push('<details>', `<summary>${t('chat.export.reasoning')}</summary>`, '', message.reasoning_content.trim(), '', '</details>', '');
		}

		lines.push(content.trim(), '');
	}

	return lines.join('\n').trimEnd() + '\n';
}
