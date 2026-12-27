import {computed} from '../lib/vue';
import type {EasterEgg} from '../../frontend/types/generated/EasterEgg';
import {useMainStore} from '../stores';
import {usePreferencesStore} from '../stores/preferencesStore';
import {CHONKS} from '../utils/easterEggs';

const queued = new Set<EasterEgg>();
const sending = new Set<EasterEgg>();
let flushing: Promise<void> | null = null;

async function flush() {
	while (queued.size > 0) {
		if (!useMainStore().preferences?.easter_eggs.enabled) {
			queued.clear();
			return;
		}
		const batch = [...queued];
		queued.clear();
		batch.forEach(egg => sending.add(egg));
		try {
			await usePreferencesStore().updatePreferences({easter_eggs: {found: batch}});
		} finally {
			batch.forEach(egg => sending.delete(egg));
		}
	}
}

export function useEasterEggs() {
	const store = useMainStore();
	const enabled = computed(() => store.preferences?.easter_eggs.enabled ?? false);
	const found = computed(() => store.preferences?.easter_eggs.found ?? []);
	const foundChonks = computed(() => CHONKS.filter(egg => found.value.includes(egg)));
	const familyComplete = computed(() => foundChonks.value.length === CHONKS.length);

	function meet(egg: EasterEgg) {
		if (!enabled.value || found.value.includes(egg) || queued.has(egg) || sending.has(egg)) return;
		queued.add(egg);
		if (!flushing) {
			flushing = flush().finally(() => {
				flushing = null;
			});
		}
	}

	return {enabled, found, foundChonks, familyComplete, meet};
}
