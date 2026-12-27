import {View, Text, Scroll} from 'nsh';
import {attributes} from '../../../lib/page-parts';
import {useEmit} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlInput, WideScroll} from '../../../ui/html';
import SettingsDefaultModelPicker from '../DefaultModelPicker';
import SettingsMarkdownField from '../MarkdownField';
import ImagePicker from '../../ImagePicker';
import {ShadLabel, ShadInput, ShadButton, ShadSwitch} from '../../../ui';
import {NuxtLink} from '../../../lib/nuxt';
import {AlertTriangle, Check, Copy, Loader2, Swords, Wand2, X} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {ModelList} from '../../../../frontend/types/chat';
import {computed} from '../../../lib/vue';
import {gatewaySnippets, gatewayBaseUrl} from '../../../utils/developer';
import {presetKey, PRESET_KEY_PREFIX} from '../../../../frontend/utils/presets';
import type {ComponentProps} from '../../../lib/vue';

export type SlugStatus = 'idle' | 'checking' | 'available' | 'taken' | 'invalid';

export default function SettingsPresetsGeneralTab(
	props: {
		form: Record<string, any>;
		slugStatus: SlugStatus;
		baseModelKey: string | null;
		slugRenamed: boolean;
		enabledLocked: boolean;
		levelsActive?: boolean;
		disabled?: boolean;
		/** An arena: no base model and no API snippet, since arenas run in web chat only. */
		arena?: boolean;
	} & ComponentProps
) {
	const emit = useEmit(props);

	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`presets.editor.${key}`);

	const curl = computed(() => gatewaySnippets(true ? gatewayBaseUrl() : '', {model: presetKey(props.form.slug), messages: [{role: 'user', content: 'Hello'}]}).curl);

	const slugHint = computed(() => {
		if (props.slugStatus === 'invalid') return t('slug_invalid');
		if (props.slugStatus === 'taken') return t('slug_taken');
		return t('slug_hint');
	});

	return (
		<View class='shrink min-w-auto block space-y-5' classList={props.classList}>
			<View class='block'>
				<Text class='text-base font-semibold text-foreground mb-1' role='header' accessibilityLevel={3}>
					{t('general_title')}
				</Text>
				<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
					{t('general_description')}
				</Text>
			</View>
			<View class='block space-y-4'>
				<View class='block space-y-1.5'>
					<ShadLabel for='preset-name'>
						<Text class='shrink min-w-auto'>{t('name')}</Text>
					</ShadLabel>
					<ShadInput
						id='preset-name'
						modelValue={props.form.name}
						testID='preset-name'
						placeholder={t('name_placeholder')}
						maxlength='100'
						onUpdateModelValue={value => emit('name', String(value))}
					/>
				</View>
				<View class='block space-y-1.5'>
					<ShadLabel for='preset-slug'>
						<Text class='shrink min-w-auto'>{t('slug')}</Text>
					</ShadLabel>
					<View class='flex items-center gap-2'>
						<View class='min-w-0 flex flex-1 items-center rounded-md border border-input bg-background focus-within:ring-1 focus-within:ring-ring'>
							<Text class='shrink min-w-auto pl-3 font-mono text-xs text-muted-foreground'>{PRESET_KEY_PREFIX}</Text>
							<HtmlInput
								class='h-9 min-w-0 flex-1 bg-transparent pr-3 font-mono text-xs outline-none'
								id='preset-slug'
								value={props.form.slug}
								testID='preset-slug'
								maxlength='64'
								spellcheck='false'
								autocomplete='off'
								onInput={event => emit('slug', (event.target as HTMLInputElement).value)}
							/>
							<View class='shrink min-w-auto block pr-3' testID='preset-slug-status' {...attributes({'data-status': props.slugStatus})}>
								<Text>
									<If
										when={props.slugStatus === 'checking'}
										else={
											<If
												when={props.slugStatus === 'available'}
												else={
													<If when={props.slugStatus === 'taken' || props.slugStatus === 'invalid'}>
														<X class='h-4 w-4 text-destructive' />
													</If>
												}
											>
												<Check class='h-4 w-4 text-success' />
											</If>
										}
									>
										<Loader2 class='h-4 w-4 animate-spin text-muted-foreground' />
									</If>
								</Text>
							</View>
						</View>
						<ShadButton
							class={cx('flex-shrink-0')}
							variant='outline'
							size='icon'
							type='button'
							accessibilityLabel={store.getTranslation('presets.settings.copy_id')}
							onClick={() => {
								store.copyToClipboard(presetKey(props.form.slug));
							}}
						>
							<Copy class='h-3.5 w-3.5' />
						</ShadButton>
					</View>
					<Text
						class={cx('text-xs', props.slugStatus === 'taken' || props.slugStatus === 'invalid' ? 'text-destructive' : 'text-muted-foreground')}
						web={{element: 'p'}}
					>
						{slugHint.value}
					</Text>
					<If when={props.slugRenamed}>
						<View class='flex items-start gap-1.5 text-xs text-warning dark:text-warning' testID='preset-slug-renamed' web={{element: 'p'}}>
							<AlertTriangle class='mt-0.5 h-3.5 w-3.5 shrink-0' />
							<Text class='shrink min-w-auto'>{t('slug_renamed')}</Text>
						</View>
					</If>
					<If when={!props.arena}>
						<View class='block text-xs text-muted-foreground' web={{element: 'p'}}>
							<Text>
								{t('api_hint')}{' '}
								<NuxtLink class='text-primary hover:underline' to='/developer/models' inline>
									<Text>{t('api_link')}</Text>
								</NuxtLink>
							</Text>
						</View>
					</If>
					<If when={!props.arena}>
						<View class='block relative rounded-md bg-muted'>
							<ShadButton
								class='absolute right-1 top-1 h-7 w-7'
								variant='ghost'
								size='icon'
								type='button'
								accessibilityLabel={store.getTranslation('developer.reveal.copy')}
								onClick={() => {
									store.copyToClipboard(curl.value);
								}}
							>
								<Copy class='h-3.5 w-3.5' />
							</ShadButton>
							<WideScroll
								class='font-mono text-xs leading-relaxed text-foreground whitespace-nowrap'
								contentClass='block p-3 pr-10'
								testID='preset-api-snippet'
							>
								<Text class='font-mono'>{curl.value}</Text>
							</WideScroll>
						</View>
					</If>
				</View>
				<If when={!props.arena}>
					<View class='block space-y-1.5' testID='preset-base-model'>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{t('model_title')}</Text>
						</ShadLabel>
						<SettingsDefaultModelPicker
							modelValue={props.baseModelKey}
							placeholder={t('choose_model')}
							disabled={props.disabled || props.levelsActive}
							onUpdateModelValue={value => emit('base-key', value)}
							onSelected={model => emit('base', model)}
						/>
						<Text class='text-xs text-muted-foreground' testID='preset-base-model-hint' web={{element: 'p'}}>
							{t(props.levelsActive ? 'model_from_levels' : 'model_description')}
						</Text>
					</View>
				</If>
				<View class='block space-y-1.5'>
					<ShadLabel for='preset-description'>
						<Text class='shrink min-w-auto'>{t('description')}</Text>
					</ShadLabel>
					<SettingsMarkdownField
						id='preset-description'
						modelValue={props.form.description}
						onUpdateModelValue={($value: any) => {
							props.form.description = $value;
						}}
						placeholder={t('description_placeholder')}
						maxlength={2000}
					/>
					<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
						{t('description_hint')}
					</Text>
				</View>
				<View class='flex items-center justify-between rounded-lg border border-border p-3'>
					<View class='shrink min-w-auto block space-y-0.5'>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{t('enabled')}</Text>
						</ShadLabel>
						<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
							{t(props.enabledLocked ? 'disabled_by_admin' : 'enabled_description')}
						</Text>
					</View>
					<ShadSwitch
						modelValue={props.form.is_enabled}
						onUpdateModelValue={($value: any) => {
							props.form.is_enabled = $value;
						}}
						disabled={props.enabledLocked}
						testID='preset-enabled'
					/>
				</View>
				<If when={!props.arena}>
					<View class='flex items-center justify-between rounded-lg border border-border p-3'>
						<View class='shrink min-w-auto block space-y-0.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('subagents.preset.toggle')}</Text>
							</ShadLabel>
							<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('subagents.preset.toggle_description')}
							</Text>
						</View>
						<ShadSwitch
							modelValue={props.form.subagent}
							onUpdateModelValue={($value: any) => {
								props.form.subagent = $value;
							}}
							disabled={props.disabled}
							testID='preset-subagent'
						/>
					</View>
				</If>
				<View class='block space-y-1.5'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{t('icon')}</Text>
					</ShadLabel>
					<ImagePicker
						modelValue={props.form.icon}
						onUpdateModelValue={($value: any) => {
							props.form.icon = $value;
						}}
						disabled={props.disabled}
						testId='preset-icon'
						fallbackSlot={() => (
							<If when={props.arena} else={<Wand2 class='h-1/2 w-1/2 text-primary' />}>
								<Swords class='h-1/2 w-1/2 text-primary' />
							</If>
						)}
					/>
				</View>
			</View>
		</View>
	);
}
