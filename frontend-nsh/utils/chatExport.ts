import {document} from '../lib/browser';
import type {ChatMessage, ChatWithMessages} from '../../frontend/types/chat';
import {slugifyPart} from '../../frontend/utils/presets';

export type AssistantContentFormatter = (message: ChatMessage) => string;

export type ExportTranslate = (key: string, args?: {[key: string]: any}) => string;

/**
 * Sanitizes a chat title or ID into a safe download filename stem.
 */
export function sanitizeFilename(raw: string | null | undefined, fallbackId: string): string {
	return slugifyPart(raw ?? '').slice(0, 60) || `chat-${fallbackId}`;
}

/** One line per image or file of a message, as the import writes them. */
function attachmentLines(message: ChatMessage): string[] {
	return (message.content_parts ?? []).flatMap(part => {
		if (part.type === 'file') return [`📎 ${part.filename}`];
		return part.type === 'image' ? ['📎'] : [];
	});
}

/**
 * Formats a chat and its messages as an OxideChat JSON export string.
 */
export function formatChatAsJson(data: ChatWithMessages, formatAssistantContent?: AssistantContentFormatter, exportedAt: string = new Date().toISOString()): string {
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

		const attachments = attachmentLines(message);
		if (content.trim()) lines.push(content.trim(), '');
		if (attachments.length > 0) lines.push(attachments.join('  \n'), '');
	}

	return lines.join('\n').trimEnd() + '\n';
}
