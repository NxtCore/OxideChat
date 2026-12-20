import {collectInitialState, isSafeStateKey, sanitizeStateValue, type UiNode} from '~/utils/interactiveUi';
import type {InteractiveActionEvent} from '~/composables/useInteractiveUiHost';
import type {ChatMessage} from '~/types/chat';
import {useChatStore} from '~/stores/chatStore';

function formatActionValue(value: unknown): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'boolean') return value ? 'Yes' : 'No';
	if (typeof value === 'number' || typeof value === 'string') return String(value);
	if (Array.isArray(value)) return value.map(formatActionValue).join(', ');
	try {
		return JSON.stringify(value);
	} catch {
		return '';
	}
}

export function formatInteractiveAction(event: InteractiveActionEvent): string {
	if (event.prompt && event.prompt.trim()) {
		return event.prompt.trim();
	}
	const header = event.label?.trim() || event.action?.trim() || 'Action';
	const entries = event.payload ? Object.entries(event.payload).filter(([, v]) => v !== undefined) : [];
	if (entries.length > 0) {
		const lines = entries.map(([k, v]) => `- **${k}**: ${formatActionValue(v)}`);
		return `${header}\n\n${lines.join('\n')}`;
	}
	if (event.action && event.label && event.action.trim().toLowerCase() !== event.label.trim().toLowerCase()) {
		return `${event.label.trim()} (${event.action.trim()})`;
	}
	return header;
}

export function useInteractiveUiMessage(getMessage: () => ChatMessage, getUiNodes: () => UiNode[], getIsStreaming: () => boolean, isEnabled: () => boolean) {
	const chatStore = useChatStore();
	const {sendAndStream} = useChatStream();
	const {$customFetch} = useNuxtApp();
	const chatId = chatStore.activeChat?.id;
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

	async function persistNow() {
		if (saveTimer !== null) {
			clearTimeout(saveTimer);
			saveTimer = null;
		}
		if (saving || !dirty || !chatId || getIsStreaming() || !isEnabled()) return;
		const id = getMessage().id;
		if (!id || id.startsWith('streaming-')) return;

		saving = true;
		saveFailed.value = false;
		try {
			while (dirty) {
				dirty = false;
				const snapshot = state.value;
				getMessage().ui_state = snapshot;
				try {
					await $customFetch(`/api/v1/chats/${chatId}/messages/${id}/ui-state`, {
						method: 'PUT',
						body: {ui_state: snapshot},
					});
				} catch {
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
		if (!changed) return;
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

	watch(getIsStreaming, streaming => {
		if (!streaming) void persistNow();
	});

	onBeforeUnmount(() => void persistNow());

	function canSend() {
		return isEnabled() && chatId && chatStore.activeChat?.id === chatId && !chatStore.isStreaming;
	}

	function reviewAction(event: InteractiveActionEvent) {
		if (canSend()) pendingMessage.value = formatInteractiveAction(event);
	}

	function confirmAction() {
		const text = pendingMessage.value;
		pendingMessage.value = '';
		if (!text || !chatId || !canSend()) return;
		void persistNow();
		void sendAndStream(chatId, text);
	}

	return {state, initialState, applyPatch, reviewAction, pendingMessage, confirmAction, saveFailed, persistNow};
}
