import {navigator} from '../lib/browser';
import {ref, onMounted, computed} from '../lib/vue';
import {useMainStore} from '../stores';

/** The translated name of the key that `Mod` stands for in shortcuts on this device. */
export function useModKey() {
	const store = useMainStore();
	const isMac = ref(false);
	onMounted(() => {
		isMac.value = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
	});
	return computed(() => store.getTranslation(`chat.shortcuts.key_${isMac.value ? 'cmd' : 'ctrl'}`));
}
