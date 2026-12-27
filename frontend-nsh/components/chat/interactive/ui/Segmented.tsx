import {View, Text} from 'nsh';
import {unref, each} from '../../../../lib/vue';
import {cx} from '../../../../lib/utils';
import {HtmlButton} from '../../../../ui/html';
import {ShadLabel} from '../../../../ui';
import {asString, normalizeOptions, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiSegmented(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {str, array, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

	const options = computed(() => normalizeOptions(array('options')));
	const selected = computed(() => {
		const current = asString(bound.value);
		return current || options.value[0]?.value || '';
	});

	return (
		<View class='shrink min-w-auto block space-y-1.5' testID={unref(bindKey) ? `interactive-segmented-${unref(bindKey)}` : 'interactive-segmented'}>
			<If when={str('label')}>
				<ShadLabel class='text-xs font-medium text-foreground'>
					<Text class='shrink min-w-auto'>{str('label')}</Text>
				</ShadLabel>
			</If>
			<Text>
				<View
					class='w-fit inline-flex max-w-full flex-wrap items-center gap-1 rounded-lg bg-muted p-1'
					role='radiogroup'
					accessibilityLabel={str('label') || undefined}
				>
					<Each of={each(options.value)} key={opt => opt.value}>
						{opt => (
							<HtmlButton
								class={cx(
									'shrink min-w-auto rounded-md px-3 py-1 text-xs font-medium transition-colors',
									selected.value === opt().value ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
								)}
								type='button'
								role='radio'
								testID={`interactive-segmented-option-${opt().value}`}
								onClick={() => {
									setBound(opt().value, true);
								}}
								accessibilityState={{checked: selected.value === opt().value}}
							>
								<Text>{opt().label}</Text>
							</HtmlButton>
						)}
					</Each>
				</View>
			</Text>
		</View>
	);
}
