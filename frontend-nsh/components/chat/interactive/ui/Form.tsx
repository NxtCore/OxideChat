import {View, Text} from 'nsh';
import {unref} from '../../../../lib/vue';
import {HtmlForm} from '../../../../ui/html';
import {ShadButton} from '../../../../ui';
import {useMainStore} from '../../../../stores';
import {isSafeStateKey, type UiElementNode, type UiNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiForm(props: {node: UiElementNode; path: string} & ComponentProps) {
	const store = useMainStore();
	const {host, str} = useInteractiveUiNode(() => props.node);

	function boundKeys(nodes: UiNode[], keys = new Set<string>()): Set<string> {
		for (const child of nodes) {
			if (child.kind !== 'element') continue;
			const bind = child.props.bind;
			if (bind?.kind === 'literal' && typeof bind.value === 'string' && isSafeStateKey(bind.value)) keys.add(bind.value);
			boundKeys(child.children, keys);
		}
		return keys;
	}

	function pick(source: Record<string, unknown>): Record<string, unknown> {
		const out: Record<string, unknown> = {};
		for (const key of boundKeys(props.node.children)) {
			if (Object.hasOwn(source, key)) out[key] = source[key];
		}
		return out;
	}

	function onSubmit() {
		if (host.disabled.value) return;
		const action = str('action', 'submit');
		host.action({action, label: str('submitLabel') || action, payload: pick(host.state.value)});
	}

	function onReset() {
		const patch = pick(host.initialState.value);
		if (Object.keys(patch).length > 0) host.updateState(patch, true);
	}

	return (
		<HtmlForm class='shrink min-w-auto space-y-3' testID='interactive-form' onSubmit={onSubmit}>
			<InteractiveUiChildren nodes={props.node.children} path={props.path} />
			<View class='flex flex-wrap items-center gap-2 pt-1'>
				<ShadButton type='submit' size='sm' disabled={unref(host).disabled.value} testID='interactive-form-submit'>
					<Text class='shrink min-w-auto'>{str('submitLabel') || store.getTranslation('chat.interactive_ui.submit')}</Text>
				</ShadButton>
				<If when={str('resetLabel')}>
					<ShadButton type='button' variant='outline' size='sm' testID='interactive-form-reset' onClick={onReset}>
						<Text class='shrink min-w-auto'>{str('resetLabel')}</Text>
					</ShadButton>
				</If>
			</View>
		</HtmlForm>
	);
}
