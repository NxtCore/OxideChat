import {View, Text} from 'nsh';
import {useEmit, useModel, each} from '../../../lib/vue';
import {ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem, ShadButton} from '../../../ui';
import {Sparkles, Key, Loader2} from '../../../lib/icons';
import DefaultModelPicker from '../DefaultModelPicker';
import ConfigFileNotice from '../ConfigFileNotice';
import {DisabledArea} from '../../../ui/html';
import {useMainStore} from '../../../stores';
import type {Tool} from '../../../../legacy/types/tools';
import {
	ShadDialog as Dialog,
	ShadDialogContent as DialogContent,
	ShadDialogDescription as DialogDescription,
	ShadDialogFooter as DialogFooter,
	ShadDialogHeader as DialogHeader,
	ShadDialogTitle as DialogTitle,
} from '../../../ui';
import {ShadInput as Input} from '../../../ui';
import {ShadLabel as Label} from '../../../ui';
import {ref, computed, watch} from '../../../lib/vue';
import {useBuiltinToolTemplates} from '../../../composables/useBuiltinToolTemplates';
import {translateOr} from '../../../utils/translate';
import {toolSettings, saveToolSettings} from '../../../composables/api/tools';
import {adminImageModelsPath, adminImageModelProvidersPath, adminModelsPath} from '../../../composables/api/models';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsToolsSettingsDialog(
	props: {
		tool: Tool | null;
	} & ComponentProps
) {
	const emit = useEmit(props);

	const open = useModel<boolean>(props, 'open', {default: false});

	const store = useMainStore();

	const saving = ref(false);
	const managed = computed(() => !!props.tool?.managed_by_config_file);
	const userSettings = ref<Record<string, string>>({});

	const builtinToolTemplates = useBuiltinToolTemplates();

	const allSettingsFields = computed<Record<string, any>>(() => {
		const template = props.tool?.source_kind === 'BUILTIN' ? builtinToolTemplates.value.find(({name}) => name === props.tool?.name) : undefined;
		return (template ?? props.tool)?.settings_schema?.properties ?? {};
	});

	const settingsFields = computed(() =>
		Object.fromEntries(
			Object.entries(allSettingsFields.value).filter(([, field]) =>
				Object.entries(field.visible_when ?? {}).every(([other, value]) => userSettings.value[other] === value)
			)
		)
	);

	const isImagegenSettings = computed(() => props.tool?.source_config?.builtin_id === 'imagegen');

	const imageModelTitle = computed(() => translateOr('settings.tools.image_model_title', store.getTranslation('settings.tools.settings')));
	const imageModelDescription = computed(() => translateOr('settings.tools.image_model_description', ''));
	const imageModelPlaceholder = computed(() => translateOr('settings.tools.image_model_placeholder', store.getTranslation('settings.tools.select_placeholder')));

	watch(open, async isOpen => {
		if (!isOpen || !props.tool) return;
		try {
			userSettings.value = ((await toolSettings(props.tool.id)) as Record<string, string>) || {};
		} catch {
			userSettings.value = {};
		}
	});

	async function saveSettings() {
		if (!props.tool) return;
		saving.value = true;
		try {
			const hidden = Object.keys(allSettingsFields.value).filter(key => !(key in settingsFields.value));
			const settings = Object.fromEntries(Object.entries(userSettings.value).filter(([key]) => !hidden.includes(key)));
			await saveToolSettings(props.tool.id, {settings});
			store.toast(store.getTranslation('settings.tools.settings_saved'), {type: 'success'});
			open.value = false;
			emit('saved');
		} catch (e: any) {
			store.toast(store.getTranslation('settings.tools.settings_save_failed'), {type: 'error', description: e.message});
		} finally {
			saving.value = false;
		}
	}

	return (
		<Dialog
			open={open.value}
			onUpdateOpen={($value: any) => {
				open.value = $value;
			}}
		>
			<DialogContent class='sm:max-w-[440px]'>
				<DialogHeader>
					<DialogTitle class='flex items-center gap-3'>
						<If when={isImagegenSettings.value} else={<Key class='h-5 w-5 text-primary' />}>
							<Sparkles class='h-5 w-5 text-primary' />
						</If>
						<Text>{isImagegenSettings.value ? imageModelTitle.value : store.getTranslation('settings.tools.settings')}</Text>
					</DialogTitle>
					<DialogDescription>
						<Text>
							{isImagegenSettings.value
								? imageModelDescription.value
								: store.getTranslation('settings.tools.settings_description', {name: props.tool?.display_name || props.tool?.name})}
						</Text>
					</DialogDescription>
				</DialogHeader>
				<View class='block space-y-4 py-4'>
					<If when={managed.value}>
						<ConfigFileNotice hint='tool' testID='tool-settings-config-file' />
					</If>
					<DisabledArea disabled={managed.value}>
						<Each of={Object.entries(settingsFields.value)} key={([key]) => key}>
							{entry => {
								const [key, field] = [() => entry()[0], () => entry()[1]];
								return (
									<View class='block space-y-2'>
										<Label for={`setting-${key()}`}>
											<Text>{field().title || key()}</Text>
										</Label>
										<If
											when={field().format === 'model-picker'}
											else={
												<If
													when={field().enum && field().enum.length > 0}
													else={
														<Input
															id={`setting-${key()}`}
															testID={`setting-${key()}`}
															modelValue={userSettings.value[key()]}
															onUpdateModelValue={($value: any) => {
																userSettings.value[key()] = $value;
															}}
															type={field().secret ? 'password' : 'text'}
															placeholder={field().description || ''}
														/>
													}
												>
													<ShadSelect
														modelValue={userSettings.value[key()]}
														onUpdateModelValue={($value: any) => {
															userSettings.value[key()] = $value;
														}}
													>
														<ShadSelectTrigger class='w-full' id={`setting-${key()}`} testID={`setting-${key()}`}>
															<ShadSelectValue placeholder={store.getTranslation('settings.tools.select_placeholder')} />
														</ShadSelectTrigger>
														<ShadSelectContent>
															<Each of={each(field().enum)} key={option => option}>
																{option => (
																	<ShadSelectItem value={option()}>
																		<Text>{option()}</Text>
																	</ShadSelectItem>
																)}
															</Each>
														</ShadSelectContent>
													</ShadSelect>
												</If>
											}
										>
											<DefaultModelPicker
												modelValue={userSettings.value[key()]}
												onUpdateModelValue={($value: any) => {
													userSettings.value[key()] = $value;
												}}
												endpoint={adminImageModelsPath}
												providerEndpoint={adminImageModelProvidersPath}
												selectedModelEndpoint={adminModelsPath}
												valueMode='uuid'
												placeholder={imageModelPlaceholder.value}
											/>
										</If>
										<If when={field().description && field().enum}>
											<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
												{field().description}
											</Text>
										</If>
									</View>
								);
							}}
						</Each>
					</DisabledArea>
				</View>
				<DialogFooter>
					<ShadButton
						variant='outline'
						onClick={() => {
							open.value = false;
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation(managed.value ? 'common.close' : 'common.cancel')}</Text>
					</ShadButton>
					<If when={!managed.value}>
						<ShadButton onClick={saveSettings} disabled={saving.value}>
							<If when={saving.value}>
								<Loader2 class='h-4 w-4 animate-spin' />
							</If>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
						</ShadButton>
					</If>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
