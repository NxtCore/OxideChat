import {View, Text} from 'nsh';
import {unref, each} from '../../../../lib/vue';
import {ShadLabel, ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem} from '../../../../ui';
import {useMainStore} from '../../../../stores';
import {asString, normalizeOptions, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiSelect(props: {node: UiElementNode; path: string} & ComponentProps) {
	const store = useMainStore();
	const {str, array, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

	const options = computed(() => normalizeOptions(array('options')));

	function onChange(val: unknown) {
		if (val != null) setBound(String(val), true);
	}

	return (
		<View class='shrink min-w-auto block space-y-1.5' testID={unref(bindKey) ? `interactive-select-${unref(bindKey)}` : 'interactive-select'}>
			<If when={str('label')}>
				<ShadLabel class='text-xs font-medium text-foreground'>
					<Text class='shrink min-w-auto'>{str('label')}</Text>
				</ShadLabel>
			</If>
			<ShadSelect modelValue={asString(unref(bound))} onUpdateModelValue={onChange}>
				<ShadSelectTrigger class='w-full'>
					<ShadSelectValue placeholder={str('placeholder') || store.getTranslation('chat.interactive_ui.select_placeholder')} />
				</ShadSelectTrigger>
				<ShadSelectContent>
					<Each of={each(options.value)} key={opt => opt.value}>
						{opt => (
							<ShadSelectItem value={opt().value}>
								<Text>{opt().label}</Text>
							</ShadSelectItem>
						)}
					</Each>
				</ShadSelectContent>
			</ShadSelect>
		</View>
	);
}
