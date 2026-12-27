import {ref} from '../lib/vue';

const politeMessage = ref('');
const assertiveMessage = ref('');

let lastPoliteAt = 0;
let politeTimer: ReturnType<typeof setTimeout> | null = null;
let assertiveTimer: ReturnType<typeof setTimeout> | null = null;

export function useLiveAnnouncer() {
	function announcePolite(message: string, throttleMs = 500) {
		const trimmed = message.trim();
		if (!trimmed) return;
		const now = Date.now();
		const emit = () => {
			lastPoliteAt = Date.now();
			politeMessage.value = '';
			queueMicrotask(() => {
				politeMessage.value = trimmed;
			});
		};
		if (politeTimer) {
			clearTimeout(politeTimer);
			politeTimer = null;
		}
		if (now - lastPoliteAt >= throttleMs) {
			emit();
		} else {
			politeTimer = setTimeout(emit, throttleMs - (now - lastPoliteAt));
		}
	}

	function announceAssertive(message: string) {
		const trimmed = message.trim();
		if (!trimmed) return;
		if (assertiveTimer) {
			clearTimeout(assertiveTimer);
			assertiveTimer = null;
		}
		assertiveMessage.value = '';
		assertiveTimer = setTimeout(() => {
			assertiveMessage.value = trimmed;
		}, 16);
	}

	function announce(message: string, politeness: 'polite' | 'assertive' = 'polite') {
		if (politeness === 'assertive') {
			announceAssertive(message);
		} else {
			announcePolite(message);
		}
	}

	return {
		politeMessage,
		assertiveMessage,
		announce,
		announcePolite,
		announceAssertive,
	};
}
