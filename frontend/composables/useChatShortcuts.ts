import {useEventListener} from '@vueuse/core';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';

function isEditableTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable || !!target.closest('[contenteditable="true"]');
}

function hasOpenDialog(): boolean {
	return typeof document !== 'undefined' && !!document.querySelector('[role="dialog"]');
}

export function useChatShortcuts() {
	const helpOpen = useState<boolean>('chat-shortcuts-help-open', () => false);
	const store = useMainStore();
	const chatStore = useChatStore();
	const router = useRouter();

	useEventListener(typeof window !== 'undefined' ? window : undefined, 'keydown', (event: KeyboardEvent) => {
		if (!store.auth.isAuthenticated || !chatStore.initialized) return;
		if (event.isComposing || event.keyCode === 229) return;

		const mod = event.metaKey || event.ctrlKey;
		const dialogOpen = hasOpenDialog();

		if (mod && !event.shiftKey && !event.altKey && (event.key === '/' || event.code === 'Slash')) {
			if (dialogOpen && !helpOpen.value) return;
			event.preventDefault();
			helpOpen.value = !helpOpen.value;
			return;
		}

		if (event.key === 'Escape' && !mod && !event.altKey && !event.shiftKey) {
			if (helpOpen.value) {
				helpOpen.value = false;
				return;
			}
			if (dialogOpen) return;
			if (chatStore.canStop) {
				event.preventDefault();
				chatStore.stop().catch(() => {});
			}
			return;
		}

		if (dialogOpen) return;

		if (mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'o') {
			event.preventDefault();
			chatStore.setActiveChat(null);
			router.push('/');
			return;
		}

		if (isEditableTarget(event.target)) return;

		if (!mod && !event.altKey && !event.shiftKey && event.key === '/') {
			const textarea = document.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer"] textarea');
			if (textarea && !textarea.disabled) {
				event.preventDefault();
				textarea.focus();
			}
			return;
		}

		if (!mod && !event.altKey && event.key === '?') {
			event.preventDefault();
			helpOpen.value = !helpOpen.value;
		}
	});

	return {helpOpen};
}
