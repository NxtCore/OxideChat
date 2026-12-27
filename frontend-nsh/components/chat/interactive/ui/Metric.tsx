import {View, Text} from 'nsh';
import {cx} from '../../../../lib/utils';
import type {UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiMetric(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {resolved, str} = useInteractiveUiNode(() => props.node);

	const formatted = computed(() => {
		const v = resolved.value.value;
		if (v === null || v === undefined) return '—';
		if (typeof v === 'number') return Number.isFinite(v) ? v.toLocaleString() : '—';
		return String(v);
	});

	return (
		<View class='shrink min-w-auto block rounded-lg border border-border bg-muted/30 px-3.5 py-2.5' testID='interactive-metric'>
			<If when={str('label')}>
				<Text class='text-xs font-medium text-muted-foreground' web={{element: 'p'}}>
					{str('label')}
				</Text>
			</If>
			<Text class={cx('mt-0.5 text-xl font-semibold tracking-tight tabular-nums text-foreground')} testID='interactive-metric-value' web={{element: 'p'}}>
				{formatted.value}
			</Text>
			<If when={str('detail')}>
				<Text class='mt-0.5 text-xs text-muted-foreground' web={{element: 'p'}}>
					{str('detail')}
				</Text>
			</If>
		</View>
	);
}
