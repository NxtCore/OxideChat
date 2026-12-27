import {View, Text} from 'nsh';
import {unref} from '../../../../lib/vue';
import {ShadLabel, ShadTextarea, ShadInput} from '../../../../ui';
import {asEnum, type UiElementNode} from '../../../../../frontend/utils/interactiveUi';
import {useInteractiveUiNode} from '../../../../composables/useInteractiveUiHost';
import {computed} from '../../../../lib/vue';
import type {ComponentProps} from '../../../../lib/vue';

export default function ChatInteractiveUiInput(props: {node: UiElementNode; path: string} & ComponentProps) {
	const {resolved, str, bool, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

	const type = computed(() => asEnum(resolved.value.type, ['text', 'number', 'email', 'date'] as const, 'text'));
	const value = computed(() => (bound.value == null ? '' : String(bound.value)));

	function onChange(val: string | number) {
		if (type.value === 'number') {
			if (String(val).trim() === '') return setBound(null, false);
			const n = Number(val);
			if (Number.isFinite(n)) setBound(n, false);
		} else {
			setBound(String(val), false);
		}
	}

	function onBlur() {
		if (bound.value !== undefined) setBound(bound.value, true);
	}

	return (
		<View class='shrink min-w-auto block space-y-1.5' testID={unref(bindKey) ? `interactive-input-${unref(bindKey)}` : 'interactive-input'}>
			<If when={str('label')}>
				<ShadLabel class='text-xs font-medium text-foreground'>
					<Text class='shrink min-w-auto'>{str('label')}</Text>
				</ShadLabel>
			</If>
			<If
				when={bool('multiline')}
				else={
					<ShadInput type={type.value} modelValue={value.value} placeholder={str('placeholder') || undefined} onUpdateModelValue={onChange} onBlur={onBlur} />
				}
			>
				<ShadTextarea modelValue={value.value} placeholder={str('placeholder') || undefined} rows='3' onUpdateModelValue={onChange} onBlur={onBlur} />
			</If>
		</View>
	);
}
