import {Dynamic} from '../../../../lib/vue';
import {cx} from '../../../../lib/utils';
import type {UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiHeading(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {num} = useInteractiveUiNode(() => props.node);

	const level = computed(() => Math.max(1, Math.min(4, Math.trunc(num('level', 3)))));
	const classes = computed(() => {
		switch (level.value) {
			case 1:
				return 'text-xl font-bold tracking-tight text-foreground';
			case 2:
				return 'text-lg font-semibold tracking-tight text-foreground';
			case 4:
				return 'text-sm font-semibold text-foreground';
			default:
				return 'text-base font-semibold text-foreground';
		}
	});

	return (
		<Dynamic class={cx(classes.value)} is={`h${level.value}`}>
			<InteractiveUiChildren nodes={props.node.children} path={props.path} />
		</Dynamic>
	);
}
