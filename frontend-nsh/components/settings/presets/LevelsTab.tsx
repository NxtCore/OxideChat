import {DragHandle} from '../SortableList';
import {View, Text} from 'nsh';
import {attributes} from '../../../lib/page-parts';
import {each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlButton, HtmlInput} from '../../../ui/html';
import SettingsSortableList from '../SortableList';
import SettingsDefaultModelPicker from '../DefaultModelPicker';
import {ShadButton, ShadLabel, ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem, ShadInput} from '../../../ui';
import {ArrowDown, ArrowUp, Circle, CircleDot, Gauge, GripVertical, Plus, Trash2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {ModelList} from '../../../../frontend/types/chat';
import type {LevelRow} from '../../../../frontend/utils/presets';
import {BUILTIN_LEVEL_KEYS, MAX_PRESET_LEVELS, levelRow, presetLevelLabel, MIN_PRESET_LEVELS, presetKey, isValidLevelKey} from '../../../../frontend/utils/presets';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsPresetsLevelsTab(
	props: {
		form: {levels: LevelRow[]; default_level: string | null};
		slug: string;
		baseModel: ModelList | null;
		disabled?: boolean;
	} & ComponentProps
) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`presets.editor.${key}`);

	const INHERIT = '__preset__';
	const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const;

	function effortLabel(effort: string) {
		return store.getTranslation(`chat.reasoning_selector.${effort === 'xhigh' ? 'extra_high' : effort}`);
	}

	function builtinLabel(key: string): string | null {
		return (BUILTIN_LEVEL_KEYS as readonly string[]).includes(key) ? store.getTranslation(`presets.level.${key}`) : null;
	}

	function isDuplicate(level: LevelRow) {
		return props.form.levels.some(other => other !== level && other.key === level.key);
	}

	function unusedKey(): string {
		const taken = new Set(props.form.levels.map(level => level.key));
		return BUILTIN_LEVEL_KEYS.find(key => !taken.has(key)) ?? Array.from({length: MAX_PRESET_LEVELS + 1}, (_, n) => `level-${n + 1}`).find(key => !taken.has(key))!;
	}

	function enable() {
		props.form.levels.push(levelRow('low', props.baseModel), levelRow('high', props.baseModel));
		props.form.default_level = 'low';
	}

	function disable() {
		props.form.levels.splice(0);
		props.form.default_level = null;
	}

	function add() {
		props.form.levels.push(levelRow(unusedKey(), null));
	}

	function remove(index: number) {
		const [removed] = props.form.levels.splice(index, 1);
		if (removed && props.form.default_level === removed.key) props.form.default_level = props.form.levels[0]?.key ?? null;
	}

	function move(index: number, step: number) {
		const target = index + step;
		if (target < 0 || target >= props.form.levels.length) return;
		const [level] = props.form.levels.splice(index, 1);
		if (level) props.form.levels.splice(target, 0, level);
	}

	function setKey(level: LevelRow, value: string) {
		const key = value.trim();
		if (props.form.default_level === level.key && !isDuplicate(level)) props.form.default_level = key;
		level.key = key;
	}

	function selectModel(level: LevelRow, model: ModelList | null) {
		level.model_id = model?.id ?? '';
		level.model_key = model?.model_id ?? null;
		level.model_name = model?.display_name ?? null;
	}

	return (
		<View class='shrink min-w-auto block space-y-5' classList={props.classList}>
			<View class='block'>
				<Text class='mb-1 text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
					{t('levels_title')}
				</Text>
				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
					{t('levels_description')}
				</Text>
			</View>
			<If
				when={props.form.levels.length === 0}
				else={
					<>
						<View class='block space-y-3' role='radiogroup' accessibilityLabel={t('level_default')}>
							<SettingsSortableList items={props.form.levels} itemKey={level => String(level.uid)} disabled={props.disabled}>
								{(slot: any) => (
									<View
										class='block space-y-3 rounded-lg border border-border bg-card p-3'
										testID='preset-level'
										{...attributes({'data-level': slot.item.key})}
									>
										<View class='flex items-center gap-2'>
											<DragHandle
												class={cx('shrink min-w-auto block drag-handle cursor-grab touch-none text-muted-foreground')}
												accessibilityHint={t('level_drag')}
											>
												<Text>
													<GripVertical class='h-4 w-4' />
												</Text>
											</DragHandle>
											<View class='flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary'>
												<Text class='shrink min-w-auto'>{slot.index + 1}</Text>
											</View>
											<Text class='min-w-0 flex-1 truncate text-sm font-medium'>
												{presetLevelLabel(slot.item, store.getTranslation) || t('level_untitled')}
											</Text>
											<HtmlButton
												class={cx(
													'shrink min-w-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs hover:bg-muted',
													props.form.default_level === slot.item.key ? 'text-primary' : 'text-muted-foreground'
												)}
												type='button'
												role='radio'
												disabled={props.disabled}
												testID='preset-level-default'
												onClick={() => {
													props.form.default_level = slot.item.key;
												}}
												accessibilityState={{checked: props.form.default_level === slot.item.key}}
											>
												<If when={props.form.default_level === slot.item.key} else={<Circle class='h-3.5 w-3.5' />}>
													<CircleDot class='h-3.5 w-3.5' />
												</If>
												<Text class='shrink min-w-auto'>{t('level_default')}</Text>
											</HtmlButton>
											<ShadButton
												class='h-7 w-7'
												variant='ghost'
												size='icon'
												type='button'
												disabled={props.disabled || slot.index === 0}
												accessibilityLabel={t('level_up')}
												onClick={() => {
													move(slot.index, -1);
												}}
											>
												<ArrowUp class='h-3.5 w-3.5' />
											</ShadButton>
											<ShadButton
												class='h-7 w-7'
												variant='ghost'
												size='icon'
												type='button'
												disabled={props.disabled || slot.index === props.form.levels.length - 1}
												accessibilityLabel={t('level_down')}
												onClick={() => {
													move(slot.index, 1);
												}}
											>
												<ArrowDown class='h-3.5 w-3.5' />
											</ShadButton>
											<ShadButton
												class='h-7 w-7'
												variant='ghost'
												size='icon'
												type='button'
												disabled={props.disabled || props.form.levels.length <= MIN_PRESET_LEVELS}
												accessibilityLabel={t('level_remove')}
												testID='preset-level-remove'
												onClick={() => {
													remove(slot.index);
												}}
											>
												<Trash2 class='h-3.5 w-3.5' />
											</ShadButton>
										</View>
										<View class='grid gap-3 sm:grid-cols-2'>
											<View class='shrink block space-y-1.5' testID='preset-level-model'>
												<ShadLabel>
													<Text class='shrink min-w-auto'>{t('level_model')}</Text>
												</ShadLabel>
												<SettingsDefaultModelPicker
													modelValue={slot.item.model_key}
													placeholder={t('choose_model')}
													disabled={props.disabled}
													onUpdateModelValue={value => (slot.item.model_key = value)}
													onSelected={model => selectModel(slot.item, model)}
												/>
											</View>
											<View class='shrink block space-y-1.5'>
												<ShadLabel>
													<Text class='shrink min-w-auto'>{t('level_reasoning')}</Text>
												</ShadLabel>
												<ShadSelect
													modelValue={slot.item.reasoning.effort ?? INHERIT}
													disabled={props.disabled}
													onUpdateModelValue={value => (slot.item.reasoning.effort = value === INHERIT ? null : String(value))}
												>
													<ShadSelectTrigger class='h-9 w-full text-xs' testID='preset-level-reasoning'>
														<ShadSelectValue />
													</ShadSelectTrigger>
													<ShadSelectContent>
														<ShadSelectItem class='text-xs' value={INHERIT}>
															<Text>{t('level_reasoning_inherit')}</Text>
														</ShadSelectItem>
														<Each of={each(EFFORTS)} key={effort => effort}>
															{effort => (
																<ShadSelectItem class='text-xs' value={effort()}>
																	<Text>{effortLabel(effort())}</Text>
																</ShadSelectItem>
															)}
														</Each>
													</ShadSelectContent>
												</ShadSelect>
											</View>
											<View class='shrink block space-y-1.5'>
												<ShadLabel>
													<Text class='shrink min-w-auto'>{t('level_label')}</Text>
												</ShadLabel>
												<ShadInput
													modelValue={slot.item.label}
													onUpdateModelValue={($value: any) => {
														slot.item.label = $value;
													}}
													maxlength='40'
													testID='preset-level-label'
													placeholder={builtinLabel(slot.item.key) ?? t('level_label_placeholder')}
												/>
											</View>
											<View class='shrink block space-y-1.5'>
												<ShadLabel>
													<Text class='shrink min-w-auto'>{t('level_key')}</Text>
												</ShadLabel>
												<View class='flex items-center rounded-md border border-input bg-background focus-within:ring-1 focus-within:ring-ring'>
													<Text class='shrink max-w-32 truncate pl-3 font-mono text-xs text-muted-foreground'>
														{presetKey(props.slug || '…')}
														{':'}
													</Text>
													<HtmlInput
														class='h-9 min-w-0 flex-1 bg-transparent pr-3 font-mono text-xs outline-none'
														value={slot.item.key}
														testID='preset-level-key'
														maxlength='32'
														spellcheck='false'
														autocomplete='off'
														disabled={props.disabled}
														onInput={event => setKey(slot.item, (event.target as HTMLInputElement).value)}
													/>
												</View>
												<If
													when={!isValidLevelKey(slot.item.key)}
													else={
														<If when={isDuplicate(slot.item)}>
															<Text class='text-xs text-destructive' web={{element: 'p'}}>
																{t('level_key_taken')}
															</Text>
														</If>
													}
												>
													<Text class='text-xs text-destructive' web={{element: 'p'}}>
														{t('level_key_invalid')}
													</Text>
												</If>
											</View>
											<View class='shrink block space-y-1.5 sm:col-span-2'>
												<ShadLabel>
													<Text class='shrink min-w-auto'>{t('level_hint')}</Text>
												</ShadLabel>
												<ShadInput
													modelValue={slot.item.hint}
													onUpdateModelValue={($value: any) => {
														slot.item.hint = $value;
													}}
													maxlength='100'
													testID='preset-level-hint'
													placeholder={t('level_hint_placeholder')}
												/>
											</View>
										</View>
									</View>
								)}
							</SettingsSortableList>
						</View>
						<View class='flex flex-wrap items-center gap-2'>
							<ShadButton
								variant='outline'
								type='button'
								disabled={props.disabled || props.form.levels.length >= MAX_PRESET_LEVELS}
								testID='preset-levels-add'
								onClick={add}
							>
								<Plus class='h-4 w-4' />
								<Text class='shrink min-w-auto'>{t('level_add')}</Text>
							</ShadButton>
							<ShadButton
								class='text-muted-foreground'
								variant='ghost'
								type='button'
								disabled={props.disabled}
								testID='preset-levels-disable'
								onClick={disable}
							>
								<Text class='shrink min-w-auto'>{t('levels_disable')}</Text>
							</ShadButton>
						</View>
						<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
							{t('levels_note')}
						</Text>
					</>
				}
			>
				<View class='block rounded-lg border border-dashed border-border p-5 text-center' testID='preset-levels-empty'>
					<Text>
						<Gauge class='mx-auto h-6 w-6 text-muted-foreground' />
					</Text>
					<Text class='mt-2 text-sm text-muted-foreground' web={{element: 'p'}}>
						{t('levels_empty')}
					</Text>
					<Text>
						<ShadButton class='mt-3' variant='outline' type='button' disabled={props.disabled} testID='preset-levels-enable' onClick={enable}>
							<Plus class='h-4 w-4' />
							<Text class='shrink min-w-auto'>{t('levels_enable')}</Text>
						</ShadButton>
					</Text>
				</View>
			</If>
		</View>
	);
}
