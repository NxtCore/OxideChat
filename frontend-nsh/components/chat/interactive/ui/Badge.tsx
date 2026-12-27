import {ShadBadge} from '../../../../ui';
import {asEnum, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiBadge(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {resolved} = useInteractiveUiNode(() => props.node);

	const variant = computed(() => asEnum(resolved.value.variant, ['default', 'secondary', 'outline', 'destructive'] as const, 'secondary'));

	return (
		<ShadBadge variant={variant.value}>
			<InteractiveUiChildren nodes={props.node.children} path={props.path} />
		</ShadBadge>
	);
}
