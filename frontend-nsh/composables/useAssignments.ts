import {useNuxtApp} from '../lib/nuxt';
import {ref, computed, inject} from '../lib/vue';
import {useMainStore} from '../stores';
import type {AssignmentTarget, AssignmentsResponse} from '../../frontend/types/assignments';
import {SETTINGS_FORM_KEY} from './useSettingsForm';

const signature = (targets: AssignmentTarget[]) =>
	JSON.stringify(
		targets
			.filter(target => !target.inherited && !target.owner)
			.map(({kind, id, role}) => [kind, id, role ?? null])
			.sort()
	);

/**
 * Assignments are staged: `stage` keeps a draft and the page's save bar writes it with one `PUT …/assignments`.
 * Inside a page with `useSettingsForm` the draft joins that form by itself; the component that owns the form passes `part` to `settingsForm.register`, and a dialog sets `standalone` and calls `save` from its own footer.
 */
export function useAssignments(options: {path?: string; standalone?: boolean; saved?: () => unknown; first?: () => boolean} = {}) {
	const store = useMainStore();
	const {$customFetch} = useNuxtApp();
	const data = ref<AssignmentsResponse | null>(null);
	const draft = ref<AssignmentTarget[] | null>(null);
	let current = options.path ?? '';

	const targets = computed(() => draft.value ?? data.value?.targets ?? []);
	const isDirty = computed(() => draft.value !== null && data.value !== null && signature(draft.value) !== signature(data.value.targets));

	async function load(path: string) {
		current = path;
		data.value = null;
		draft.value = null;
		try {
			const loaded = await $customFetch<AssignmentsResponse>(path);
			if (current === path) data.value = loaded;
		} catch {
			if (current === path) store.toast(store.getTranslation('assignments.load_error'), {type: 'error'});
		}
	}

	function stage(next: AssignmentTarget[]) {
		draft.value = next;
	}

	function reset() {
		draft.value = null;
	}

	async function save() {
		const path = current;
		const submitted = draft.value;
		const body = {targets: targets.value.filter(target => !target.inherited && !target.owner).map(({kind, id, role}) => ({kind, id, ...(role ? {role} : {})}))};
		const saved = await $customFetch<AssignmentsResponse>(path, {method: 'PUT', body});
		if (current === path) {
			data.value = saved;
			if (draft.value === submitted) draft.value = null;
		}
		await options.saved?.();
	}

	const part = {isDirty: () => isDirty.value, save, reset, first: options.first};
	const form = options.standalone ? null : inject(SETTINGS_FORM_KEY, null);
	form?.register(part);

	return {data, targets, isDirty, load, stage, save, reset, part, confirmDiscard: () => form?.confirmDiscard() ?? Promise.resolve(true)};
}
