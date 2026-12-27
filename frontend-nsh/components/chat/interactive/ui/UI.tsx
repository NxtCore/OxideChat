import type {UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUI(props: {node: UiElementNode; path: string} & ComponentProps) {
	return <InteractiveUiChildren nodes={props.node.children} path={props.path} />;
}
