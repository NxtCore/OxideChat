import {cx} from '../../lib/utils';
import {View, Text} from 'nsh';
import {useModel, each} from '../../lib/vue';
import {
	ShadButton,
	ShadInput,
	ShadDropdownMenu,
	ShadDropdownMenuTrigger,
	ShadBadge,
	ShadDropdownMenuContent,
	ShadDropdownMenuSeparator,
	ShadDropdownMenuLabel,
	ShadDropdownMenuCheckboxItem,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
} from '../../ui';
import {Plus, Trash2, ChevronDown} from '../../lib/icons';
import {useMainStore} from '../../stores';
import type {FixedModel} from '../../../frontend/types/generated/FixedModel';
import type {Protocol} from '../../../frontend/types/generated/Protocol';
import {CHAT_PROTOCOLS} from '../../../frontend/types/generated/protocols';
import {FIXED_MODEL_CAPABILITIES, FIXED_MODEL_INPUTS, FIXED_MODEL_OUTPUTS} from '../../../frontend/utils/cloudProviders';
import type {ComponentProps} from '../../lib/vue';

type Field = 'capabilities' | 'input_modalities' | 'output_modalities';

export default function SettingsProviderModelsEditor(props: ComponentProps) {
	const store = useMainStore();
	const models = useModel<FixedModel[]>(props, 'modelValue', {required: true});

	const groups: {field: Field; label: string; codes: string[]}[] = [
		{field: 'capabilities', label: 'settings.providers.models_capabilities', codes: FIXED_MODEL_CAPABILITIES},
		{field: 'input_modalities', label: 'settings.providers.models_inputs', codes: FIXED_MODEL_INPUTS},
		{field: 'output_modalities', label: 'settings.providers.models_outputs', codes: FIXED_MODEL_OUTPUTS},
	];

	const features = (model: FixedModel) => [
		...model.capabilities,
		...model.input_modalities.filter(code => code !== 'TEXT').map(code => `${code} →`),
		...model.output_modalities.filter(code => code !== 'TEXT').map(code => `→ ${code}`),
	];

	function toggle(model: FixedModel, field: Field, code: string, checked: boolean) {
		const rest = model[field].filter(entry => entry !== code);
		model[field] = checked ? [...rest, code] : rest;
	}

	function add() {
		models.value = [...models.value, {id: '', alias: '', capabilities: [], input_modalities: [], output_modalities: []}];
	}

	function remove(index: number) {
		models.value = models.value.filter((_, position) => position !== index);
	}

	return (
		<View class='shrink min-w-auto block space-y-2' testID='provider-models'>
			<Each of={each(models.value)} key={(model, index) => index}>
				{(model, index) => (
					<View class='block space-y-2 rounded-md border border-border p-2' testID={`provider-model-${index()}`}>
						<View class='flex items-center gap-2'>
							<ShadInput
								class='font-mono text-xs'
								modelValue={model().id}
								onUpdateModelValue={($value: any) => {
									model().id = $value;
								}}
								type='text'
								placeholder={store.getTranslation('settings.providers.models_id')}
								accessibilityLabel={store.getTranslation('settings.providers.models_id')}
								testID={`provider-model-id-${index()}`}
							/>
							<ShadInput
								class='font-mono text-xs'
								modelValue={model().alias}
								onUpdateModelValue={($value: any) => {
									model().alias = $value;
								}}
								type='text'
								placeholder={store.getTranslation('settings.providers.models_alias')}
								accessibilityLabel={store.getTranslation('settings.providers.models_alias')}
								testID={`provider-model-alias-${index()}`}
							/>
							<ShadButton
								class='h-8 w-8 shrink-0'
								variant='ghost'
								size='icon'
								accessibilityLabel={store.getTranslation('settings.providers.models_remove')}
								onClick={() => {
									remove(index());
								}}
							>
								<Trash2 class='h-4 w-4' />
							</ShadButton>
						</View>
						<ShadDropdownMenu>
							<ShadDropdownMenuTrigger asChild>
								<ShadButton
									class='h-auto min-h-8 w-full justify-between font-normal'
									variant='outline'
									size='sm'
									testID={`provider-model-features-${index()}`}
								>
									<View class='shrink min-w-auto flex flex-wrap gap-1'>
										<Each of={each(features(model()))} key={code => code}>
											{code => (
												<ShadBadge variant='secondary'>
													<Text class='shrink min-w-auto'>{code()}</Text>
												</ShadBadge>
											)}
										</Each>
										<If when={!features(model()).length}>
											<Text class='shrink min-w-auto text-muted-foreground'>{store.getTranslation('settings.providers.models_features')}</Text>
										</If>
									</View>
									<ChevronDown class='h-4 w-4 shrink-0 opacity-50' />
								</ShadButton>
							</ShadDropdownMenuTrigger>
							<ShadDropdownMenuContent class={cx('max-h-80 w-(--reka-dropdown-menu-trigger-width) overflow-y-auto')} align='start'>
								<Each of={each(groups)} key={(group, groupIndex) => group.field}>
									{(group, groupIndex) => (
										<>
											<If when={groupIndex()}>
												<ShadDropdownMenuSeparator />
											</If>
											<ShadDropdownMenuLabel class='text-xs text-muted-foreground'>
												<Text>{store.getTranslation(group().label)}</Text>
											</ShadDropdownMenuLabel>
											<Each of={each(group().codes)} key={code => code}>
												{code => (
													<ShadDropdownMenuCheckboxItem
														modelValue={model()[group().field].includes(code())}
														onSelect={event => event.preventDefault()}
														onUpdateModelValue={checked => toggle(model(), group().field, code(), checked === true)}
													>
														<Text class='shrink min-w-auto font-mono text-xs'>{code()}</Text>
													</ShadDropdownMenuCheckboxItem>
												)}
											</Each>
										</>
									)}
								</Each>
							</ShadDropdownMenuContent>
						</ShadDropdownMenu>
						<View class='block space-y-1'>
							<ShadSelect
								modelValue={model().chat_protocol ?? 'default'}
								onUpdateModelValue={value => (model().chat_protocol = value === 'default' ? null : (value as Protocol))}
							>
								<ShadSelectTrigger
									class='h-8 w-full'
									accessibilityLabel={store.getTranslation('settings.providers.models_protocol')}
									testID={`provider-model-protocol-${index()}`}
								>
									<ShadSelectValue />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<ShadSelectItem value='default'>
										<Text>{store.getTranslation('settings.providers.models_protocol_default')}</Text>
									</ShadSelectItem>
									<Each of={each(CHAT_PROTOCOLS)} key={protocol => protocol}>
										{protocol => (
											<ShadSelectItem value={protocol()}>
												<Text>{store.getTranslation(`developer.protocol.${protocol()}`)}</Text>
											</ShadSelectItem>
										)}
									</Each>
								</ShadSelectContent>
							</ShadSelect>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('settings.providers.models_protocol_hint')}
							</Text>
						</View>
					</View>
				)}
			</Each>
			<Text>
				<ShadButton class='gap-2' variant='outline' size='sm' testID='provider-model-add' onClick={add}>
					<Plus class='h-4 w-4' />
					<Text class='shrink min-w-auto'>{store.getTranslation('settings.providers.models_add')}</Text>
				</ShadButton>
			</Text>
		</View>
	);
}
