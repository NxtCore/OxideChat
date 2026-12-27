import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import SettingsDefaultModelPicker from '../DefaultModelPicker';
import {ShadButton} from '../../../ui';
import {Plus, Trash2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {ModelList} from '../../../../frontend/types/chat';
import type {LevelRow} from '../../../../frontend/utils/presets';
import {onMounted} from '../../../lib/vue';
import {MIN_PRESET_LEVELS, levelRow, MAX_PRESET_LEVELS} from '../../../../frontend/utils/presets';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsArenasModelsTab(props: {form: {levels: LevelRow[]}; disabled?: boolean} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`presets.arena.${key}`);

	onMounted(() => {
		while (props.form.levels.length < MIN_PRESET_LEVELS) props.form.levels.push(levelRow('', null));
	});

	function selectModel(level: LevelRow, model: ModelList | null) {
		level.model_id = model?.id ?? '';
		level.model_key = model?.model_id ?? null;
		level.model_name = model?.display_name ?? null;
	}

	return (
		<View class='shrink min-w-auto block space-y-4' classList={props.classList}>
			<View class='block'>
				<Text class='text-base font-semibold text-foreground mb-1' role='header' accessibilityLevel={3}>
					{t('models_title')}
				</Text>
				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
					{t('models_description')}
				</Text>
			</View>
			<Each of={each(props.form.levels)} key={(level, index) => level.uid}>
				{(level, index) => (
					<View class='flex items-center gap-2' testID='arena-model-row'>
						<Text class='w-6 shrink-0 text-center text-xs text-muted-foreground'>{index() + 1}</Text>
						<SettingsDefaultModelPicker
							class='flex-1'
							modelValue={level().model_key}
							placeholder={store.getTranslation('presets.editor.choose_model')}
							disabled={props.disabled}
							onUpdateModelValue={value => (level().model_key = value)}
							onSelected={model => selectModel(level(), model)}
						/>
						<ShadButton
							class='h-8 w-8 shrink-0'
							variant='ghost'
							size='icon'
							disabled={props.disabled || props.form.levels.length <= MIN_PRESET_LEVELS}
							accessibilityLabel={t('remove_model')}
							testID='arena-model-remove'
							onClick={() => {
								props.form.levels.splice(index(), 1);
							}}
						>
							<Trash2 class='h-3.5 w-3.5' />
						</ShadButton>
					</View>
				)}
			</Each>
			<Text>
				<ShadButton
					variant='outline'
					size='sm'
					disabled={props.disabled || props.form.levels.length >= MAX_PRESET_LEVELS}
					testID='arena-model-add'
					onClick={() => {
						props.form.levels.push(levelRow('', null));
					}}
				>
					<Plus class='h-4 w-4' />
					<Text class='shrink min-w-auto'>{t('add_model')}</Text>
				</ShadButton>
			</Text>
		</View>
	);
}
