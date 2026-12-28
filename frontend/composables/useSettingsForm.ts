import {window} from '../lib/browser';
import {ref, shallowReactive, computed, onScopeDispose, provide, onMounted, onBeforeUnmount, reactive} from '../lib/vue';
import {errorMessage} from '../utils/format';
import type {InjectionKey} from '../lib/vue';
import {onBeforeRouteLeave} from '../lib/nuxt';
import {useMainStore} from '../stores';

export interface SettingsFormOptions<T> {
	value: () => T;
	restore: (saved: T) => void;
	save: () => Promise<void>;
	savedKey: string;
	errorKey: string;
	normalize?: (value: T) => unknown;
	canEdit?: () => boolean;
	validate?: () => string | null;
}

/** Something saved with the page's form through its own request, such as a list of assignments. */
export interface SettingsFormPart {
	isDirty: () => boolean;
	save: () => Promise<void>;
	reset: () => void;
	/** True when this part must be saved before the form, because the form's own save is only valid afterwards. */
	first?: () => boolean;
}

export const SETTINGS_FORM_KEY: InjectionKey<{register: (part: SettingsFormPart) => void; confirmDiscard: () => Promise<boolean>}> = Symbol('settingsForm');

export function useSettingsForm<T>(options: SettingsFormOptions<T>) {
	const store = useMainStore();

	const comparable = (value: T) => JSON.stringify(options.normalize ? options.normalize(value) : value);

	const savedValue = ref(JSON.stringify(options.value()));
	const savedComparable = ref(comparable(options.value()));
	const saving = ref(false);
	const leavePromptOpen = ref(false);
	let answerLeavePrompt: ((discard: boolean) => void) | null = null;

	const parts = shallowReactive<SettingsFormPart[]>([]);

	const ownDirty = computed(() => (options.canEdit?.() ?? true) && comparable(options.value()) !== savedComparable.value);
	const isDirty = computed(() => ownDirty.value || parts.some(part => part.isDirty()));

	function register(part: SettingsFormPart) {
		parts.push(part);
		onScopeDispose(() => parts.splice(parts.indexOf(part), 1));
	}

	function markSaved() {
		savedValue.value = JSON.stringify(options.value());
		savedComparable.value = comparable(options.value());
	}

	function reset() {
		options.restore(JSON.parse(savedValue.value) as T);
		for (const part of parts) part.reset();
	}

	async function save(): Promise<boolean> {
		if (saving.value || !isDirty.value) return false;
		const invalid = ownDirty.value ? options.validate?.() : null;
		if (invalid) {
			store.toast(store.getTranslation(options.errorKey), {type: 'error', description: store.getTranslation(invalid)});
			return false;
		}
		saving.value = true;
		try {
			const dirty = parts.filter(part => part.isDirty());
			const early = dirty.filter(part => part.first?.());
			for (const part of early) await part.save();
			if (ownDirty.value) {
				await options.save();
				markSaved();
			}
			for (const part of dirty.filter(part => !early.includes(part))) await part.save();
			store.toast(store.getTranslation(options.savedKey), {type: 'success'});
			return true;
		} catch (e: any) {
			store.toast(store.getTranslation(options.errorKey), {type: 'error', description: errorMessage(e, '')});
			return false;
		} finally {
			saving.value = false;
		}
	}

	function confirmDiscard(): Promise<boolean> {
		if (!isDirty.value) return Promise.resolve(true);
		leavePromptOpen.value = true;
		return new Promise(resolve => {
			answerLeavePrompt = resolve;
		});
	}

	function answerLeave(discard: boolean) {
		leavePromptOpen.value = false;
		if (discard) reset();
		answerLeavePrompt?.(discard);
		answerLeavePrompt = null;
	}

	function warnBeforeUnload(event: BeforeUnloadEvent) {
		if (isDirty.value) event.preventDefault();
	}

	provide(SETTINGS_FORM_KEY, {register, confirmDiscard});
	onBeforeRouteLeave(() => confirmDiscard());
	onMounted(() => window.addEventListener('beforeunload', warnBeforeUnload));
	onBeforeUnmount(() => window.removeEventListener('beforeunload', warnBeforeUnload));

	return reactive({isDirty, saving, leavePromptOpen, save, reset, markSaved, confirmDiscard, answerLeave, register});
}

export type SettingsForm = ReturnType<typeof useSettingsForm>;
