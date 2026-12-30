import {window, document, native} from '../lib/browser';
import {useState, useRouter} from '../lib/nuxt';
import {useEventListener} from '../lib/vueuse';
import {useMainStore} from '../stores';
import {useChatStore} from '../stores/chatStore';
import {hasOpenLayer} from '../ui';
import {activeField} from '../lib/screen';
import {teleported} from '../lib/teleport';

const COMPOSER_TEXTAREA_ID = 'chat-composer-textarea';

function isEditableTarget(target: EventTarget | null): boolean {
	if (native) return !!activeField();
	if (!(target instanceof window.HTMLElement)) return false;
	const tag = target.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable || !!target.closest('[contenteditable="true"]');
}

function focusInInspector(): boolean {
	if (native) return !!teleported('chat-inspector');
	return !!document.getElementById('chat-inspector')?.contains(document.activeElement);
}

export function useChatShortcuts() {
	const helpOpen = useState<boolean>('chat-shortcuts-help-open', () => false);
	const searchOpen = useState<boolean>('chat-search-open', () => false);
	const store = useMainStore();
	const chatStore = useChatStore();
	const router = useRouter();

	useEventListener(
		typeof window !== 'undefined' ? window : undefined,
		'keydown',
		(event: KeyboardEvent) => {
			if (!store.auth.isAuthenticated || !chatStore.initialized) return;
			if (event.isComposing || event.keyCode === 229) return;

			const mod = event.metaKey || event.ctrlKey;
			const layerOpen = hasOpenLayer();

			if (mod && !event.altKey && event.key === '/') {
				if (layerOpen && !helpOpen.value) return;
				event.preventDefault();
				helpOpen.value = !helpOpen.value;
				return;
			}

			if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
				if (layerOpen && !searchOpen.value) return;
				event.preventDefault();
				searchOpen.value = !searchOpen.value;
				return;
			}

			if (event.key === 'Escape' && !mod && !event.altKey && !event.shiftKey) {
				if (helpOpen.value) {
					helpOpen.value = false;
					return;
				}
				if (layerOpen || focusInInspector()) return;
				const composerTextarea = document.getElementById(COMPOSER_TEXTAREA_ID);
				if (isEditableTarget(event.target) && (native ? activeField() : event.target) !== composerTextarea) return;
				if (chatStore.canStop) {
					event.preventDefault();
					chatStore.stop().catch(() => {});
				}
				return;
			}

			if (layerOpen) return;

			if (mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'o') {
				event.preventDefault();
				chatStore.setActiveChat(null);
				router.push('/');
				return;
			}

			if (isEditableTarget(event.target)) return;

			if (!mod && !event.altKey && event.key === '/') {
				const textarea = document.getElementById(COMPOSER_TEXTAREA_ID) as HTMLTextAreaElement | null;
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
		},
		{capture: true}
	);

	return {helpOpen, searchOpen};
}
