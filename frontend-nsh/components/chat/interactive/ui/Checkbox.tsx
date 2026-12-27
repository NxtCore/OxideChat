import {View, Text} from 'nsh';
import {unref} from '../../../../lib/vue';
import {HtmlLabel} from '../../../../ui/html';
import {ShadCheckbox} from '../../../../ui';
import type {UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiCheckbox(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {str, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

	return (
		<HtmlLabel
			class='shrink min-w-auto flex cursor-pointer items-start gap-2.5 rounded-md py-1'
			testID={unref(bindKey) ? `interactive-checkbox-${unref(bindKey)}` : 'interactive-checkbox'}
		>
			<ShadCheckbox class='mt-0.5' modelValue={Boolean(unref(bound))} onUpdateModelValue={val => setBound(val === true, true)} />
			<View class='shrink min-w-auto block space-y-0.5 leading-tight'>
				<If when={str('label')}>
					<Text class='block text-sm font-medium text-foreground'>{str('label')}</Text>
				</If>
				<If when={str('description')}>
					<Text class='block text-xs text-muted-foreground'>{str('description')}</Text>
				</If>
			</View>
		</HtmlLabel>
	);
}
