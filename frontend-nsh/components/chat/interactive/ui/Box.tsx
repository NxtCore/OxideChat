import {View} from 'nsh';
import {cx} from '../../../../lib/utils';
import {asEnum, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiBox(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {resolved, num, bool} = useInteractiveUiNode(() => props.node);

	const classes = computed(() => {
		const cols = Math.trunc(num('columns', 0));
		const gap = asEnum(resolved.value.gap, ['sm', 'md', 'lg'] as const, 'md');
		const gapClass = gap === 'sm' ? 'gap-2' : gap === 'lg' ? 'gap-5' : 'gap-3';
		const padded = bool('padded') ? 'p-3.5' : '';
		const bordered = bool('bordered') ? 'rounded-lg border border-border bg-card' : '';

		if (cols >= 1 && cols <= 4) {
			const gridCols =
				cols === 1
					? 'grid-cols-1'
					: cols === 2
						? 'grid-cols-1 sm:grid-cols-2'
						: cols === 3
							? 'grid-cols-1 sm:grid-cols-3'
							: 'grid-cols-1 sm:grid-cols-2 md:grid-cols-4';
			return ['grid', gridCols, gapClass, padded, bordered];
		}

		const dir = asEnum(resolved.value.direction, ['column', 'row'] as const, 'column');
		const wrap = bool('wrap') ? 'flex-wrap' : '';
		const align = asEnum(resolved.value.align, ['start', 'center', 'end', 'stretch'] as const, 'stretch');
		const justify = asEnum(resolved.value.justify, ['start', 'between', 'center', 'end'] as const, 'start');
		const alignClass = align === 'start' ? 'items-start' : align === 'center' ? 'items-center' : align === 'end' ? 'items-end' : 'items-stretch';
		const justifyClass = justify === 'between' ? 'justify-between' : justify === 'center' ? 'justify-center' : justify === 'end' ? 'justify-end' : 'justify-start';
		return ['flex', dir === 'row' ? 'flex-row' : 'flex-col', wrap, gapClass, alignClass, justifyClass, padded, bordered];
	});

	return (
		<View class={cx('shrink min-w-auto block', classes.value)}>
			<InteractiveUiChildren nodes={props.node.children} path={props.path} />
		</View>
	);
}
