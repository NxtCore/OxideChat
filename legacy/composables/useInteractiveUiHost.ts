import type {InjectionKey, Ref} from 'vue';
import {asBoolean, asNumber, asString, isSafeStateKey, resolveProps, type UiElementNode} from '~/utils/interactiveUi';

export interface InteractiveActionEvent {
	action: string;
	label: string;
	prompt?: string;
	payload?: Record<string, unknown>;
}

/** What an interactive answer shares with every component inside it: its state and the two ways out (state updates and actions for the model). */
export interface InteractiveUiHost {
	state: Readonly<Ref<Record<string, unknown>>>;
	initialState: Readonly<Ref<Record<string, unknown>>>;
	disabled: Readonly<Ref<boolean>>;
	updateState(patch: Record<string, unknown>, immediate: boolean): void;
	action(event: InteractiveActionEvent): void;
}

const HOST: InjectionKey<InteractiveUiHost> = Symbol('interactive-ui-host');

export function provideInteractiveUiHost(host: InteractiveUiHost) {
	provide(HOST, host);
}

export function useInteractiveUiHost(): InteractiveUiHost {
	return inject(HOST, () => ({state: ref({}), initialState: ref({}), disabled: ref(true), updateState: () => {}, action: () => {}}), true);
}

/** Resolved props and the bound state value of one component, for the views in `components/chat/interactive/ui/`. */
export function useInteractiveUiNode(getNode: () => UiElementNode) {
	const host = useInteractiveUiHost();
	const resolved = computed(() => resolveProps(getNode().props, host.state.value));
	const str = (name: string, fallback = '') => asString(resolved.value[name], fallback);
	const num = (name: string, fallback: number) => asNumber(resolved.value[name], fallback);
	const bool = (name: string, fallback = false) => asBoolean(resolved.value[name], fallback);
	const array = (name: string): unknown[] => {
		const v = resolved.value[name];
		return Array.isArray(v) ? v : [];
	};
	const bindKey = computed(() => {
		const key = str('bind');
		return isSafeStateKey(key) ? key : '';
	});
	const bound = computed(() => (bindKey.value && Object.hasOwn(host.state.value, bindKey.value) ? host.state.value[bindKey.value] : undefined));
	function setBound(value: unknown, immediate: boolean) {
		if (bindKey.value) host.updateState({[bindKey.value]: value}, immediate);
	}
	return {host, resolved, str, num, bool, array, bindKey, bound, setBound};
}
