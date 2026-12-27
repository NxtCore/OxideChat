import {View, Text} from 'nsh';
import {css} from '../../../../lib/vue';
import {cx} from '../../../../lib/utils';
import {asEnum, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiProgress(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {resolved, str, num} = useInteractiveUiNode(() => props.node);

	const max = computed(() => Math.max(0.0001, num('max', 100)));
	const pct = computed(() => Math.round(Math.min(100, Math.max(0, (num('value', 0) / max.value) * 100))));

	const barClass = computed(() => {
		const variant = asEnum(resolved.value.variant, ['default', 'success', 'warning', 'destructive'] as const, 'default');
		if (variant === 'success') return 'bg-success';
		if (variant === 'warning') return 'bg-warning';
		if (variant === 'destructive') return 'bg-destructive';
		return 'bg-primary';
	});

	return (
		<View class='shrink min-w-auto block space-y-1.5' testID='interactive-progress'>
			<View class='flex items-center justify-between gap-2 text-xs'>
				<Text class='shrink truncate font-medium text-foreground'>{str('label')}</Text>
				<Text class='min-w-auto shrink-0 tabular-nums text-muted-foreground'>{str('detail') || `${pct.value}%`}</Text>
			</View>
			<View class='block h-2.5 w-full overflow-hidden rounded-full bg-muted' role='progressbar' accessibilityLabel={str('label') || undefined}>
				<View class={cx('block h-full rounded-full transition-all duration-200', barClass.value)} style={css({width: `${pct.value}%`})} />
			</View>
		</View>
	);
}
