import type {EasterEgg} from '~/types/generated/EasterEgg';
import {useMainStore} from '~/stores';
import {usePreferencesStore} from '~/stores/preferencesStore';
import {CHONKS} from '~/utils/easterEggs';

export function useEasterEggs() {
	const store = useMainStore();
	const enabled = computed(() => store.preferences?.easter_eggs.enabled ?? false);
	const found = computed(() => store.preferences?.easter_eggs.found ?? []);
	const familyComplete = computed(() => CHONKS.every(egg => found.value.includes(egg)));

	function meet(egg: EasterEgg) {
		if (!enabled.value || found.value.includes(egg)) return;
		inflight(`easter-egg-${egg}`, () => usePreferencesStore().updatePreferences({easter_eggs: {found: [egg]}}));
	}

	return {enabled, found, familyComplete, meet};
}
