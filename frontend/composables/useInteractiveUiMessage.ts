import {collectInitialState, isSafeStateKey, sanitizeStateValue, type UiNode} from '~/utils/interactiveUi';
import type {InteractiveActionEvent} from '~/components/chat/interactive/InteractiveUiNode.vue';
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

export function useInteractiveUiMessage(
	getMessage: () => ChatMessage,
	getUiNodes: () => UiNode[],
	getIsStreaming: () => boolean,
	getBlind: () => boolean
) {
	const chatStore = useChatStore();
	const {sendAndStream} = useChatStream();
	const state = shallowRef<Record<string, unknown>>({});
	const initialState = ref<Record<string, unknown>>({});
	const touchedKeys = new Set<string>();
	let dirty = false;
	let dirtyDuringStream = false;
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
		if (!dirty && !dirtyDuringStream) return;
		const msg = getMessage();
		const chatId = chatStore.activeChat?.id;
		if (!chatId || !msg.id || msg.id.startsWith('streaming-') || getBlind()) return;

		const snapshot: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(state.value)) {
			if (isSafeStateKey(k)) {
				const clean = sanitizeStateValue(v);
				if (clean !== undefined) snapshot[k] = clean;
			}
		}
		dirty = false;
		dirtyDuringStream = false;
		msg.ui_state = snapshot;

		try {
			const {$customFetch} = useNuxtApp();
			await $customFetch(`/api/v1/chats/${chatId}/messages/${msg.id}/ui-state`, {
				method: 'PUT',
				body: {ui_state: snapshot},
			});
		} catch (error) {
			console.error('Failed to persist interactive UI state:', error);
		}
	}

	function applyPatch(patch: Record<string, unknown>, immediate: boolean) {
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

		if (getIsStreaming() || msg.id.startsWith('streaming-')) {
			dirtyDuringStream = true;
			return;
		}

		dirty = true;
		if (immediate) {
			void persistNow();
		} else {
			if (saveTimer !== null) clearTimeout(saveTimer);
			saveTimer = setTimeout(() => {
				void persistNow();
			}, 250);
		}
	}

	watch(
		() => [getIsStreaming(), getMessage().id] as const,
		([streaming, id]) => {
			if (!streaming && !id.startsWith('streaming-') && dirtyDuringStream) {
				void persistNow();
			}
		}
	);

	onBeforeUnmount(() => {
		if (dirty || dirtyDuringStream) {
			void persistNow();
		}
	});

	async function sendAction(event: InteractiveActionEvent) {
		if (getBlind() || chatStore.isStreaming) return;
		const chatId = chatStore.activeChat?.id;
		if (!chatId) return;
		if (dirty || dirtyDuringStream) {
			await persistNow();
		}
		const messageText = formatInteractiveAction(event);
		if (!messageText) return;
		await sendAndStream(chatId, messageText);
	}

	return {
		state,
		initialState,
		applyPatch,
		sendAction,
	};
}
