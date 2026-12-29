import {document, window} from '../lib/browser';

export * from '../../legacy/utils/developer';

export function gatewayBaseUrl(): string {
	return `${window.location.origin}/openai/v1`;
}

export function downloadFile(filename: string, content: string, mimeType: string): void {
	const url = URL.createObjectURL(new Blob([content], {type: mimeType}));
	const link = document.createElement('a');
	link.href = url;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(url);
}
