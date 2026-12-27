import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import {ShadInput} from '../../../ui';
import {useMainStore} from '../../../stores';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsPresetsStartersTab(props: {form: Record<string, any>} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`presets.editor.${key}`);

	return (
		<View class='shrink min-w-auto block space-y-5' classList={props.classList}>
			<View class='block'>
				<Text class='text-base font-semibold text-foreground mb-1' role='header' accessibilityLevel={3}>
					{t('starters_title')}
				</Text>
				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
					{t('starters_description')}
				</Text>
			</View>
			<View class='block space-y-2'>
				<Each of={each(props.form.starters)} key={(_, index) => index}>
					{(_, index) => (
						<ShadInput
							modelValue={props.form.starters[index()]}
							onUpdateModelValue={($value: any) => {
								props.form.starters[index()] = $value;
							}}
							testID={`preset-starter-${index()}`}
							placeholder={index() === 0 ? t('starter_placeholder') : ''}
							maxlength='300'
						/>
					)}
				</Each>
			</View>
		</View>
	);
}
