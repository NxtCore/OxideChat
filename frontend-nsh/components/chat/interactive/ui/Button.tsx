import {Text} from 'nsh';
import {ShadButton} from '../../../../ui';
import {asEnum, evaluateStateUpdates, resolveProps, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiButton(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {host, resolved, str, bool} = useInteractiveUiNode(() => props.node);

	const variant = computed(() => asEnum(resolved.value.variant, ['default', 'secondary', 'outline', 'ghost', 'destructive'] as const, 'default'));
	const sendsToModel = computed(() => Boolean(str('action') || str('prompt')));
	const isDisabled = computed(() => bool('disabled') || (sendsToModel.value && host.disabled.value));

	function onClick() {
		const setStmt = str('set');
		let nextState = host.state.value;
		if (setStmt) {
			const patch = evaluateStateUpdates(setStmt, host.state.value);
			if (Object.keys(patch).length > 0) {
				nextState = {...host.state.value, ...patch};
				host.updateState(patch, true);
			}
		}

		const action = str('action');
		const prompt = str('prompt');
		if ((!action && !prompt) || host.disabled.value) return;

		const rawPayload = props.node.props.payload ? resolveProps({payload: props.node.props.payload}, nextState).payload : undefined;
		const payload = rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload) ? (rawPayload as Record<string, unknown>) : undefined;
		host.action({action, label: str('label') || action, prompt: prompt || undefined, payload});
	}

	return (
		<ShadButton
			type='button'
			variant={variant.value}
			size='sm'
			disabled={isDisabled.value}
			testID={str('action') ? `interactive-button-${str('action')}` : 'interactive-button'}
			onClick={onClick}
		>
			<If when={str('label')} else={<InteractiveUiChildren nodes={props.node.children} path={props.path} />}>
				<Text class='shrink min-w-auto'>{str('label')}</Text>
			</If>
		</ShadButton>
	);
}
