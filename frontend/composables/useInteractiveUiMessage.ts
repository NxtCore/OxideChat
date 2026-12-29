import {sessionEpoch} from '../../legacy/utils/inflight';
import {useChatStream} from './useChatStream';
import {useNuxtApp} from '../lib/nuxt';
import {ref, shallowRef, watch, onBeforeUnmount} from '../lib/vue';
import {collectInitialState, isSafeStateKey, sanitizeStateValue, type UiNode} from '../../legacy/utils/interactiveUi';
import {formatValue, type Translate} from '../../legacy/utils/interactiveUi/values';
import type {InteractiveActionEvent} from './useInteractiveUiHost';
import type {ChatMessage} from '../../legacy/types/chat';
import {isPersistedMessageId} from '../../legacy/utils/chatStream';
import {useMainStore} from '../stores';
import {useChatStore} from '../stores/chatStore';

const MAX_UI_STATE_BYTES = 32 * 1024;

function formatInteractiveAction(event: InteractiveActionEvent, t: Translate): string {
	if (event.prompt && event.prompt.trim()) {
		return event.prompt.trim();
	}
	const header = event.label?.trim() || event.action?.trim() || t('chat.interactive_ui.action');
	const entries = event.payload ? Object.entries(event.payload).filter(([, v]) => v !== undefined) : [];
	if (entries.length > 0) {
		const lines = entries.map(([k, v]) => `- **${k}**: ${formatValue(v, t)}`);
		return `${header}\n\n${lines.join('\n')}`;
	}
	if (event.action && event.label && event.action.trim().toLowerCase() !== event.label.trim().toLowerCase()) {
		return `${event.label.trim()} (${event.action.trim()})`;
	}
	return header;
}

export function useInteractiveUiMessage(getMessage: () => ChatMessage, getUiNodes: () => UiNode[], getIsStreaming: () => boolean, isEnabled: () => boolean) {
	const session = sessionEpoch();
	const chatStore = useChatStore();
	const {sendAndStream} = useChatStream();
	const {$customFetch} = useNuxtApp();
	const store = useMainStore();
	const pendingMessage = ref('');
	const saveFailed = ref(false);
	const state = shallowRef<Record<string, unknown>>({});
	const initialState = ref<Record<string, unknown>>({});
	const touchedKeys = new Set<string>();
	let dirty = false;
	let saving = false;
	let saveTimer: ReturnType<typeof setTimeout> | null = null;

	function syncFromSources() {
		const nodes = getUiNodes();
		const defaults = collectInitialState(nodes);
		initialState.value = defaults;

		const next: Record<string, unknown> = {};
		for (const key of touchedKeys) {
			if (Object.hasOwn(state.value, key)) next[key] = state.value[key];
		}
		for (const [key, val] of Object.entries(defaults)) {
			if (!touchedKeys.has(key)) next[key] = val;
		}

		const saved = getMessage().ui_state;
		if (saved && typeof saved === 'object') {
			for (const [key, val] of Object.entries(saved)) {
				if (isSafeStateKey(key) && !touchedKeys.has(key)) {
					const clean = sanitizeStateValue(val);
					if (clean !== undefined) next[key] = clean;
				}
			}
		}
		state.value = next;
	}

	watch([getUiNodes, () => getMessage().ui_state], syncFromSources, {immediate: true});

	function changedState(snapshot: Record<string, unknown>) {
		const defaults = initialState.value;
		return Object.fromEntries(
			Object.entries(snapshot).filter(([key, val]) => !Object.hasOwn(defaults, key) || JSON.stringify(val) !== JSON.stringify(defaults[key]))
		);
	}

	async function persistNow() {
		if (saveTimer !== null) {
			clearTimeout(saveTimer);
			saveTimer = null;
		}
		if (session !== sessionEpoch() || saving || !dirty || getIsStreaming() || !isEnabled()) return;
		const {id, chat_id: chatId} = getMessage();
		if (!chatId || !isPersistedMessageId(id)) return;

		saving = true;
		saveFailed.value = false;
		try {
			while (dirty && session === sessionEpoch()) {
				dirty = false;
				const snapshot = state.value;
				getMessage().ui_state = snapshot;
				try {
					await $customFetch(`/api/v1/chats/${chatId}/messages/${id}/ui-state`, {
						method: 'PUT',
						body: {ui_state: changedState(snapshot)},
					});
				} catch {
					if (session !== sessionEpoch()) return;
					if (dirty) continue;
					dirty = true;
					saveFailed.value = true;
					break;
				}
			}
		} finally {
			saving = false;
		}
	}

	function applyPatch(patch: Record<string, unknown>, immediate: boolean) {
		if (!isEnabled()) return;
		const next = {...state.value};
		let changed = false;
		for (const [key, val] of Object.entries(patch)) {
			if (!isSafeStateKey(key)) continue;
			const clean = sanitizeStateValue(val);
			if (clean === undefined) continue;
			touchedKeys.add(key);
			next[key] = clean;
			changed = true;
		}
		if (!changed || new TextEncoder().encode(JSON.stringify(next)).length > MAX_UI_STATE_BYTES) return;
		state.value = next;

		const msg = getMessage();
		msg.ui_state = {...next};

		dirty = true;
		if (getIsStreaming()) return;
		if (immediate) {
			void persistNow();
		} else {
			if (saveTimer !== null) clearTimeout(saveTimer);
			saveTimer = setTimeout(() => {
				void persistNow();
			}, 250);
		}
	}

	watch([getIsStreaming, () => getMessage().id], ([streaming]) => {
		if (!streaming) void persistNow();
	});

	onBeforeUnmount(() => void persistNow());

	function actionChatId() {
		const id = getMessage().chat_id;
		return isEnabled() && chatStore.activeChat?.id === id && !chatStore.isStreaming ? id : undefined;
	}

	function reviewAction(event: InteractiveActionEvent) {
		if (actionChatId()) pendingMessage.value = formatInteractiveAction(event, store.getTranslation);
	}

	function confirmAction() {
		const text = pendingMessage.value;
		pendingMessage.value = '';
		const chatId = actionChatId();
		if (!text || !chatId) return;
		void persistNow();
		void sendAndStream(chatId, text);
	}

	return {state, initialState, applyPatch, reviewAction, pendingMessage, confirmAction, saveFailed, persistNow};
}
