import {View} from 'nsh';
import {cx} from '../../../../lib/utils';
import {asEnum, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiText(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {resolved, bool} = useInteractiveUiNode(() => props.node);

	const VARIANTS = {
		default: 'text-foreground',
		muted: 'text-muted-foreground',
		lead: 'text-foreground/90 leading-relaxed',
		mono: 'font-mono text-foreground',
		success: 'text-primary',
		warning: 'text-warning',
		destructive: 'text-destructive',
	} as const;

	const classes = computed(() => {
		const variant = asEnum(resolved.value.variant, Object.keys(VARIANTS) as (keyof typeof VARIANTS)[], 'default');
		const size = asEnum(resolved.value.size, ['xs', 'sm', 'md', 'lg'] as const, 'sm');
		const sizeClass = size === 'xs' ? 'text-xs' : size === 'lg' ? 'text-base' : 'text-sm';
		return [VARIANTS[variant], sizeClass, bool('bold') ? 'font-semibold' : ''];
	});

	return (
		<View class={cx('shrink min-w-auto block', classes.value)} web={{element: 'p'}}>
			<InteractiveUiChildren nodes={props.node.children} path={props.path} />
		</View>
	);
}
