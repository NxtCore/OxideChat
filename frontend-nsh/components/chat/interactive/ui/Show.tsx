import {isTruthy, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiShow(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {resolved} = useInteractiveUiNode(() => props.node);

	const visible = computed(() => isTruthy(resolved.value.when));

	return (
		<If when={visible.value}>
			<InteractiveUiChildren nodes={props.node.children} path={props.path} />
		</If>
	);
}
