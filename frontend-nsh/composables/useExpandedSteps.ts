import {ref} from '../lib/vue';
export function useExpandedSteps() {
	const expanded = ref(new Set<string>());

	function toggle(key: string) {
		if (!expanded.value.delete(key)) expanded.value.add(key);
	}

	return {expanded, toggle};
}
