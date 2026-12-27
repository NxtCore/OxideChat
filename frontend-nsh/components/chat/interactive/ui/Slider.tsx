import {View, Text} from 'nsh';
import {unref} from '../../../../lib/vue';
import {ShadLabel, ShadSlider} from '../../../../ui';
import {asNumber, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiSlider(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {str, num, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

	const min = computed(() => num('min', 0));
	const max = computed(() => Math.max(min.value, num('max', 100)));
	const step = computed(() => {
		const s = num('step', 1);
		return s > 0 ? s : 1;
	});
	const value = computed(() => Math.min(max.value, Math.max(min.value, asNumber(bound.value ?? min.value, min.value))));

	function commit(vals: number[] | undefined, immediate: boolean) {
		const next = vals?.[0];
		if (typeof next === 'number' && Number.isFinite(next)) setBound(next, immediate);
	}

	return (
		<View class='shrink min-w-auto block space-y-2' testID={unref(bindKey) ? `interactive-slider-${unref(bindKey)}` : 'interactive-slider'}>
			<View class='flex items-center justify-between gap-2 text-sm'>
				<If when={str('label')}>
					<ShadLabel class='text-xs font-medium text-foreground'>
						<Text class='shrink min-w-auto'>{str('label')}</Text>
					</ShadLabel>
				</If>
				<Text
					class='shrink min-w-auto text-xs font-semibold tabular-nums text-primary'
					testID={unref(bindKey) ? `interactive-slider-value-${unref(bindKey)}` : undefined}
				>
					{str('prefix')}
					{value.value}
					{str('suffix')}
				</Text>
			</View>
			<ShadSlider
				modelValue={[value.value]}
				min={min.value}
				max={max.value}
				step={step.value}
				onUpdateModelValue={vals => commit(vals, false)}
				onValueCommit={vals => commit(vals, true)}
			/>
		</View>
	);
}
