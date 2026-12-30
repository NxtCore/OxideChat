import {View, Text} from 'nsh';
import {useEmit, each, onKeys} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlButton} from '../../../ui/html';
import {ShadInput, ShadButton} from '../../../ui';
import {useMainStore} from '../../../stores';
import {ref} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsGuardExampleList(
	props: {modelValue: string[]; tone?: 'match' | 'pass'; placeholder?: string; empty?: string; testId: string} & ComponentProps
) {
	const emit = useEmit(props);
	const store = useMainStore();
	const draft = ref('');

	function add() {
		const value = draft.value.trim();
		if (!value) return;
		emit('update:modelValue', [...props.modelValue, value]);
		draft.value = '';
	}

	function remove(index: number) {
		emit(
			'update:modelValue',
			props.modelValue.filter((_, current) => current !== index)
		);
	}

	return (
		<View class='shrink min-w-auto block space-y-2' testID={props.testId}>
			<View class='flex flex-wrap gap-1.5'>
				<Each of={each(props.modelValue)} key={(item, index) => index}>
					{(item, index) => (
						<View
							class={cx(
								'border-border shrink min-w-auto inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-xs',
								props.tone === 'match'
									? 'border-destructive/30 bg-destructive/10 text-destructive'
									: props.tone === 'pass'
										? 'border-primary/30 bg-primary/5 text-foreground'
										: 'border-border bg-muted text-foreground'
							)}
							testID={`${props.testId}-item`}
						>
							<Text class='shrink truncate'>{item()}</Text>
							<HtmlButton
								class='min-w-auto shrink-0 rounded-full px-1 opacity-60 hover:opacity-100'
								type='button'
								accessibilityLabel={store.getTranslation('common.remove')}
								onClick={() => {
									remove(index());
								}}
							>
								<Text>{'×'}</Text>
							</HtmlButton>
						</View>
					)}
				</Each>
				<If when={props.modelValue.length === 0}>
					<Text class='shrink min-w-auto text-xs text-muted-foreground'>{props.empty}</Text>
				</If>
			</View>
			<View class='flex gap-2'>
				<ShadInput
					class='h-8 text-sm'
					modelValue={draft.value}
					onUpdateModelValue={($value: any) => {
						draft.value = $value;
					}}
					placeholder={props.placeholder}
					testID={`${props.testId}-input`}
					onKeydown={onKeys('enter.prevent', add)}
				/>
				<ShadButton type='button' variant='outline' size='sm' disabled={!draft.value.trim()} testID={`${props.testId}-add`} onClick={add}>
					<Text class='shrink min-w-auto'>{store.getTranslation('guard.settings.editor.example_add')}</Text>
				</ShadButton>
			</View>
		</View>
	);
}
