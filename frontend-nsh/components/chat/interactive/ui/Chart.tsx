import {asString, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveChart from '../InteractiveChart';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiChart(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {resolved, str, array} = useInteractiveUiNode(() => props.node);

	const yKeys = computed(() => {
		const v = resolved.value.yKeys;
		return Array.isArray(v) ? v.map(item => asString(item)).filter(Boolean) : undefined;
	});

	return (
		<InteractiveChart
			type={str('type') || 'bar'}
			data={array('data')}
			xKey={str('xKey') || undefined}
			yKeys={yKeys.value}
			title={str('title') || undefined}
			unit={str('unit') || undefined}
		/>
	);
}
