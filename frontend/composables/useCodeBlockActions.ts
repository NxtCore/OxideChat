import {ref} from '../lib/vue';
import {copyFromChat} from '../utils/copy';
import {extractCodeForPreview, ICON_CHECK, ICON_COPY} from './useMarkdown';

/** Handles clicks on the copy and preview buttons that `useMarkdown` renders into code blocks. */
export function useCodeBlockActions() {
	const previewData = ref<{code: string; language: string} | null>(null);

	async function copyCode(button: HTMLElement) {
		const code = button.closest('.code-block-wrapper')?.querySelector('code');
		if (!code || !(await copyFromChat(code.textContent || ''))) return;
		button.classList.add('copied');
		button.innerHTML = ICON_CHECK;
		setTimeout(() => {
			button.classList.remove('copied');
			button.innerHTML = ICON_COPY;
		}, 2000);
	}

	function handleCodeBlockClick(event: MouseEvent) {
		const target = event.target as HTMLElement;
		const copyBtn = target.closest('.code-block-copy-btn') as HTMLElement | null;
		const previewBtn = target.closest('.code-block-preview-btn') as HTMLElement | null;

		if (copyBtn) void copyCode(copyBtn);

		if (previewBtn) {
			const result = extractCodeForPreview(previewBtn);
			if (result) previewData.value = result;
		}
	}

	function closePreview() {
		previewData.value = null;
	}

	return {previewData, handleCodeBlockClick, closePreview};
}
