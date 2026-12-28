import {window} from '../lib/browser';
import {onScopeDispose, readonly, ref, toValue, watch, type MaybeRefOrGetter, type Ref} from '../lib/vue';

const sharedNowMs = ref(Date.now());
let activeSubscribers = 0;
let intervalId: ReturnType<typeof setInterval> | null = null;

function startClock() {
	sharedNowMs.value = Date.now();
	if (intervalId !== null) return;
	if (typeof window === 'undefined') return;
	intervalId = setInterval(() => {
		sharedNowMs.value = Date.now();
	}, 1000);
}

function stopClock() {
	if (intervalId !== null) {
		clearInterval(intervalId);
		intervalId = null;
	}
}

/**
 * Shared reference-counted 1-second clock.
 * Only runs a single `setInterval` while at least one consumer is active,
 * and stops immediately when all consumers deactivate or dispose.
 */
export function useSharedSecondClock(active: MaybeRefOrGetter<boolean> = true): Readonly<Ref<number>> {
	let subscribed = false;

	function subscribe() {
		if (subscribed) return;
		subscribed = true;
		activeSubscribers += 1;
		if (activeSubscribers === 1) {
			startClock();
		} else {
			sharedNowMs.value = Date.now();
		}
	}

	function unsubscribe() {
		if (!subscribed) return;
		subscribed = false;
		activeSubscribers = Math.max(0, activeSubscribers - 1);
		if (activeSubscribers === 0) {
			stopClock();
		}
	}

	watch(
		() => Boolean(toValue(active)),
		isActive => {
			if (isActive) subscribe();
			else unsubscribe();
		},
		{immediate: true}
	);

	onScopeDispose(unsubscribe);

	return readonly(sharedNowMs);
}

/** Exposed for unit tests to inspect active subscriber/timer state. */
export function _getSharedClockState() {
	return {activeSubscribers, running: intervalId !== null};
}
