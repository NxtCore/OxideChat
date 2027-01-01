import {cx} from '../../../lib/utils';
import {navigator} from '../../../lib/browser';
import {View, Text} from 'nsh';
import {DisabledArea} from '../../../ui/html';
import SettingsMarkdownField from '../MarkdownField';
import ImagePicker from '../../ImagePicker';
import {ShadLabel, ShadInput, ShadButton, ShadSwitch} from '../../../ui';
import {Bot, Copy} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {ModelField} from '../../../../legacy/types/generated/ModelField';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsModelsGeneralTab(
	props: {
		form: Record<string, any>;
		model: Record<string, any>;
	} & ComponentProps
) {
	const store = useMainStore();
	const isManaged = (field: ModelField) => props.model.managed_by_config_file.includes(field);

	function copyModelId() {
		navigator.clipboard.writeText(props.model.model_id);
		store.toast(store.getTranslation('common.copied'), {type: 'success'});
	}

	return (
		<View class='shrink min-w-auto block space-y-5' classList={props.classList}>
			<View class='block'>
				<Text class='text-base font-semibold text-foreground mb-1' role='header' accessibilityLevel={3}>
					{store.getTranslation('settings.models.editor.general_info')}
				</Text>
				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
					{store.getTranslation('settings.models.editor.general_info_desc')}
				</Text>
			</View>
			<View class='block space-y-4'>
				<DisabledArea disabled={isManaged('name')}>
					<View class='block space-y-1.5'>
						<ShadLabel for='display-name'>
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.models.editor.display_name')}</Text>
						</ShadLabel>
						<ShadInput
							id='display-name'
							modelValue={props.form.display_name}
							onUpdateModelValue={($value: any) => {
								props.form.display_name = $value;
							}}
							placeholder={store.getTranslation('settings.models.editor.display_name_placeholder')}
						/>
					</View>
				</DisabledArea>
				<View class='block space-y-1.5'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('settings.models.editor.model_id')}</Text>
					</ShadLabel>
					<View class='flex items-center gap-2'>
						<ShadInput class='flex-1 font-mono text-xs' modelValue={`${props.model.provider.name} • ${props.model.model_id}`} disabled />
						<ShadButton class={cx('flex-shrink-0')} variant='outline' size='icon' onClick={copyModelId}>
							<Copy class='h-3.5 w-3.5' />
						</ShadButton>
					</View>
				</View>
				<DisabledArea disabled={isManaged('description')}>
					<View class='block space-y-1.5'>
						<ShadLabel for='description'>
							<Text class='shrink min-w-auto'>{store.getTranslation('settings.models.editor.description')}</Text>
						</ShadLabel>
						<SettingsMarkdownField
							id='description'
							modelValue={props.form.description}
							onUpdateModelValue={($value: any) => {
								props.form.description = $value;
							}}
							placeholder={store.getTranslation('settings.models.editor.description_placeholder')}
						/>
					</View>
				</DisabledArea>
				<DisabledArea disabled={isManaged('enabled')}>
					<View class='flex items-center justify-between rounded-lg border border-border p-3'>
						<View class='shrink min-w-auto block space-y-0.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.models.editor.enable_model')}</Text>
							</ShadLabel>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('settings.models.editor.enable_model_desc')}
							</Text>
						</View>
						<ShadSwitch
							modelValue={props.form.is_enabled}
							testID='model-enabled'
							onUpdateModelValue={($value: any) => {
								props.form.is_enabled = $value;
							}}
						/>
					</View>
				</DisabledArea>
				<View class='block space-y-1.5'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('settings.models.editor.change_icon')}</Text>
					</ShadLabel>
					<ImagePicker
						modelValue={props.form.icon}
						onUpdateModelValue={($value: any) => {
							props.form.icon = $value;
						}}
						testId='model-icon'
						fallbackSlot={() => <Bot class='h-1/2 w-1/2 text-muted-foreground' />}
					/>
				</View>
			</View>
		</View>
	);
}
