import {each} from '../../../lib/vue';
import type {UiNode} from '../../../../frontend/utils/interactiveUi';
import InteractiveUiNode from './InteractiveUiNode';
import type {ComponentProps} from '../../../lib/vue';

export default function ChatInteractiveUiChildren(props: {nodes: UiNode[]; path: string} & ComponentProps) {
	return (
		<Each of={each(props.nodes)} key={(child, idx) => `${props.path}-${idx}`}>
			{(child, idx) => <InteractiveUiNode node={child()} path={`${props.path}-${idx()}`} />}
		</Each>
	);
}
