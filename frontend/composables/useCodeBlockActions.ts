import {navigator} from '../lib/browser';
import {ref} from '../lib/vue';
import {extractCodeForPreview, ICON_CHECK, ICON_COPY} from './useMarkdown';

/** Handles clicks on the copy and preview buttons that `useMarkdown` renders into code blocks. */
export function useCodeBlockActions() {
	const previewData = ref<{code: string; language: string} | null>(null);

	function handleCodeBlockClick(event: MouseEvent) {
		const target = event.target as HTMLElement;
		const copyBtn = target.closest('.code-block-copy-btn') as HTMLElement | null;
		const previewBtn = target.closest('.code-block-preview-btn') as HTMLElement | null;

		if (copyBtn) {
			const codeEl = copyBtn.closest('.code-block-wrapper')?.querySelector('code');
			if (codeEl) {
				navigator.clipboard.writeText(codeEl.textContent || '');
				copyBtn.classList.add('copied');
				copyBtn.innerHTML = ICON_CHECK;
				setTimeout(() => {
					copyBtn.classList.remove('copied');
					copyBtn.innerHTML = ICON_COPY;
				}, 2000);
			}
		}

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
