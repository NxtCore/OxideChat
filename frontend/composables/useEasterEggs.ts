import {computed} from '../lib/vue';
import type {EasterEgg} from '../../legacy/types/generated/EasterEgg';
import {useMainStore} from '../stores';
import {usePreferencesStore} from '../stores/preferencesStore';
import {CHONKS, createDiscoveryQueue} from '../utils/easterEggs';

const discover = createDiscoveryQueue(
	() => Boolean(useMainStore().preferences?.easter_eggs.enabled),
	found => usePreferencesStore().updatePreferences({easter_eggs: {found}})
);

export function useEasterEggs() {
	const store = useMainStore();
	const enabled = computed(() => store.preferences?.easter_eggs.enabled ?? false);
	const found = computed(() => store.preferences?.easter_eggs.found ?? []);
	const foundChonks = computed(() => CHONKS.filter(egg => found.value.includes(egg)));
	const familyComplete = computed(() => foundChonks.value.length === CHONKS.length);

	function meet(egg: EasterEgg) {
		if (enabled.value && !found.value.includes(egg)) void discover(egg);
	}

	return {enabled, found, foundChonks, familyComplete, meet};
}
