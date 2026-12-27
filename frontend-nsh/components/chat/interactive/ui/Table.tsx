import type {UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveTable from '../InteractiveTable';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiTable(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {str, bool, array} = useInteractiveUiNode(() => props.node);

	return (
		<InteractiveTable
			columns={array('columns')}
			rows={array('rows')}
			sortable={bool('sortable')}
			searchable={bool('searchable')}
			caption={str('caption') || undefined}
		/>
	);
}
