import {View, Text} from 'nsh';
import {unref, each, Dynamic} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlButton, HtmlA} from '../../ui/html';
import SettingsPage from '../../components/settings/SettingsPage';
import {ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem, ShadLabel, ShadSwitch, ShadInput, ShadButton, ShadSkeleton} from '../../ui';
import {ref, computed, onMounted, watch} from '../../lib/vue';
import {useThemeStore, type ThemeSnapshot} from '../../stores/theme';
import {useMainStore} from '../../stores';
import {usePreferencesStore} from '../../stores/preferencesStore';
import ThemeCard from '../../components/themes/ThemeCard';
import ChonkCat from '../../components/chat/ChonkCat';
import {CHONKS} from '../../utils/easterEggs';
import ImportThemeDialog from '../../components/themes/ImportThemeDialog';
import type {ThemePreference} from '../../lib/apply-theme';
import type {Language} from '../../../legacy/types/generated/Language';
import type {StreamingAnimation} from '../../../legacy/types/chat';
import type {ChatStyle} from '../../../legacy/types/generated/ChatStyle';
import {CHAT_STYLES} from '../../composables/useChatStyle';
import {STREAMING_ANIMATIONS} from '../../composables/useStreamAnimation';
import {Sun, Moon, Monitor, Shuffle, Plus, RotateCcw, ExternalLink, Search, CheckCircle} from '../../lib/icons';
import {useEasterEggs} from '../../composables/useEasterEggs';
import {useSettingsForm} from '../../composables/useSettingsForm';
import type {ComponentProps} from '../../lib/vue';

type ChatDisplay = {chatStyle: ChatStyle; streamingAnimation: StreamingAnimation; useRemend: boolean; easterEggs: boolean};

export const meta: any = {titleKey: 'settings.tabs.appearance', titleFallback: 'Appearance'};

export default function PagesSettingsAppearance(props: ComponentProps) {
	const themeStore = useThemeStore();
	const mainStore = useMainStore();

	const DEFAULT_LANGUAGE = 'default';
	const languages: Language[] = ['en', 'de'];
	const language = ref<Language | null>(mainStore.preferences?.language ?? null);
	const languageChoice = computed({
		get: () => language.value ?? DEFAULT_LANGUAGE,
		set: (value: string) => (language.value = value === DEFAULT_LANGUAGE ? null : (value as Language)),
	});

	const chatStyle = ref<ChatStyle>(mainStore.preferences?.chat_style ?? 'log');
	const streamingAnimation = ref<StreamingAnimation>((mainStore.preferences?.streaming_animation as StreamingAnimation) ?? 'fade');
	const useRemend = ref(mainStore.preferences?.use_remend ?? true);
	const easterEggs = ref(mainStore.preferences?.easter_eggs.enabled ?? true);
	const eggs = useEasterEggs();

	const searchQuery = ref('');
	const showImportDialog = ref(false);

	const modes: {value: ThemePreference; label: string; icon: typeof Sun}[] = [
		{value: 'light', label: 'settings.appearance.theme_light', icon: Sun},
		{value: 'dark', label: 'settings.appearance.theme_dark', icon: Moon},
		{value: 'system', label: 'settings.appearance.theme_system', icon: Monitor},
	];

	const filteredBuiltInThemes = computed(() => {
		if (!searchQuery.value) return themeStore.builtInThemes;
		return themeStore.builtInThemes.filter(t => (t.name || mainStore.getTranslation('settings.appearance.custom_theme')).toLowerCase().includes(searchQuery.value.toLowerCase()));
	});

	const filteredCustomThemes = computed(() => {
		if (!searchQuery.value) return themeStore.customThemes;
		return themeStore.customThemes.filter(t => (t.name || mainStore.getTranslation('settings.appearance.custom_theme')).toLowerCase().includes(searchQuery.value.toLowerCase()));
	});

	const settingsForm = useSettingsForm<ThemeSnapshot & ChatDisplay & {language: Language | null}>({
		value: () => ({
			language: language.value,
			chatStyle: chatStyle.value,
			streamingAnimation: streamingAnimation.value,
			useRemend: useRemend.value,
			easterEggs: easterEggs.value,
			currentMode: themeStore.currentMode,
			modePreference: themeStore.modePreference,
			cssVars: themeStore.cssVars,
			selectedThemeUrl: themeStore.selectedThemeUrl,
			customThemeUrls: themeStore.customThemeUrls,
		}),
		normalize: ({currentMode, ...rest}) => rest,
		restore: ({
			language: savedLanguage,
			chatStyle: savedChatStyle,
			streamingAnimation: savedAnimation,
			useRemend: savedRemend,
			easterEggs: savedEasterEggs,
			...saved
		}) => {
			language.value = savedLanguage;
			chatStyle.value = savedChatStyle;
			streamingAnimation.value = savedAnimation;
			useRemend.value = savedRemend;
			easterEggs.value = savedEasterEggs;
			const customThemesChanged = JSON.stringify(saved.customThemeUrls) !== JSON.stringify(themeStore.customThemeUrls);
			themeStore.restoreSnapshot(saved);
			if (customThemesChanged) themeStore.fetchAllThemes();
		},
		savedKey: 'settings.appearance.saved',
		errorKey: 'common.error',
		save: async () => {
			const saved = await usePreferencesStore().updatePreferences({
				theme_css_vars: themeStore.cssVars,
				custom_theme_urls: themeStore.customThemeUrls,
				language: language.value,
				chat_style: chatStyle.value,
				streaming_animation: streamingAnimation.value,
				use_remend: useRemend.value,
				easter_eggs: {enabled: easterEggs.value},
			});
			if (!saved) throw new Error();
			await mainStore.applyLanguage();
		},
	});

	watch(
		() => mainStore.preferences,
		(preferences, previous) => {
			if (previous) return;
			language.value = preferences?.language ?? null;
			chatStyle.value = preferences?.chat_style ?? 'log';
			streamingAnimation.value = (preferences?.streaming_animation as StreamingAnimation) ?? 'fade';
			useRemend.value = preferences?.use_remend ?? true;
			easterEggs.value = preferences?.easter_eggs.enabled ?? true;
			settingsForm.markSaved();
			if (preferences?.custom_theme_urls?.length) {
				themeStore.fetchAllThemes();
			}
		}
	);

	onMounted(() => {
		themeStore.fetchAllThemes();
	});

	return (
		<SettingsPage
			title={mainStore.getTranslation('settings.appearance.title')}
			description={mainStore.getTranslation('settings.appearance.description')}
			form={unref(settingsForm)}
		>
			<View class='block space-y-8'>
				<View class='block space-y-4'>
					<View class='block'>
						<Text class='font-semibold text-foreground' role='header' accessibilityLevel={3}>
							{mainStore.getTranslation('settings.appearance.language')}
						</Text>
						<Text class='mt-1 text-sm text-muted-foreground' web={{element: 'p'}}>
							{mainStore.getTranslation('settings.appearance.language_description')}
						</Text>
					</View>
					<ShadSelect
						modelValue={languageChoice.value}
						onUpdateModelValue={($value: any) => {
							languageChoice.value = $value;
						}}
					>
						<ShadSelectTrigger
							class='w-full max-w-xs'
							testID='appearance-language'
							accessibilityLabel={mainStore.getTranslation('settings.appearance.language')}
						>
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem value={DEFAULT_LANGUAGE}>
								<Text>{mainStore.getTranslation('settings.appearance.language_default')}</Text>
							</ShadSelectItem>
							<Each of={each(languages)} key={code => code}>
								{code => (
									<ShadSelectItem value={code()} testID={`appearance-language-${code()}`}>
										<Text>{mainStore.getTranslation(`settings.appearance.language_${code()}`)}</Text>
									</ShadSelectItem>
								)}
							</Each>
						</ShadSelectContent>
					</ShadSelect>
				</View>
				<View class='block space-y-4'>
					<View class='block'>
						<Text class='font-semibold text-foreground' role='header' accessibilityLevel={3}>
							{mainStore.getTranslation('settings.appearance.display_mode')}
						</Text>
						<Text class='mt-1 text-sm text-muted-foreground' web={{element: 'p'}}>
							{mainStore.getTranslation('settings.appearance.display_mode_description')}
						</Text>
					</View>
					<View class='grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-3'>
						<Each of={each(modes)} key={mode => mode.value}>
							{mode => (
								<HtmlButton
									class={cx(
										'border-border shrink cursor-pointer rounded-lg border-0 bg-muted/20 p-4 text-left transition-all duration-200 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
										themeStore.modePreference === mode().value ? 'bg-primary/5 ring-1 ring-primary/20' : 'hover:ring-1 hover:ring-border'
									)}
									type='button'
									testID={`appearance-mode-${mode().value}`}
									onClick={() => {
										themeStore.setMode(mode().value);
									}}
									accessibilityState={{pressed: themeStore.modePreference === mode().value}}
								>
									<View class='flex items-center gap-3'>
										<View class='shrink flex h-8 w-8 items-center justify-center rounded-full bg-background'>
											<Dynamic class='h-4 w-4 text-foreground' is={mode().icon} accessibilityElementsHidden />
										</View>
										<View class='min-w-auto block flex-1'>
											<View class='flex items-center gap-2'>
												<Text class='shrink min-w-auto text-sm font-medium text-foreground'>{mainStore.getTranslation(mode().label)}</Text>
												<If when={themeStore.modePreference === mode().value}>
													<CheckCircle class='ml-auto h-4 w-4 text-primary' accessibilityElementsHidden />
												</If>
											</View>
										</View>
									</View>
								</HtmlButton>
							)}
						</Each>
					</View>
				</View>
				<View class='block space-y-4'>
					<View class='block'>
						<Text class='font-semibold text-foreground' role='header' accessibilityLevel={3}>
							{mainStore.getTranslation('settings.appearance.chat_style')}
						</Text>
						<Text class='mt-1 text-sm text-muted-foreground' web={{element: 'p'}}>
							{mainStore.getTranslation('settings.appearance.chat_style_description')}
						</Text>
					</View>
					<View class='grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-3'>
						<Each of={each(CHAT_STYLES)} key={style => style}>
							{style => (
								<HtmlButton
									class={cx(
										'border-border shrink cursor-pointer rounded-lg border-0 bg-muted/20 p-4 text-left transition-all duration-200 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
										chatStyle.value === style() ? 'bg-primary/5 ring-1 ring-primary/20' : 'hover:ring-1 hover:ring-border'
									)}
									type='button'
									testID={`appearance-chat-style-${style()}`}
									onClick={() => {
										chatStyle.value = style();
									}}
									accessibilityState={{pressed: chatStyle.value === style()}}
								>
									<View class='flex items-center gap-2'>
										<Text class='shrink min-w-auto text-sm font-medium text-foreground'>
											{mainStore.getTranslation(`settings.appearance.chat_style_${style()}`)}
										</Text>
										<If when={chatStyle.value === style()}>
											<CheckCircle class='ml-auto h-4 w-4 text-primary' accessibilityElementsHidden />
										</If>
									</View>
									<Text class='mt-1 text-xs text-muted-foreground' web={{element: 'p'}}>
										{mainStore.getTranslation(`settings.appearance.chat_style_${style()}_description`)}
									</Text>
								</HtmlButton>
							)}
						</Each>
					</View>
				</View>
				<View class='block space-y-4'>
					<View class='block'>
						<Text class='font-semibold text-foreground' role='header' accessibilityLevel={3}>
							{mainStore.getTranslation('settings.appearance.streaming_animation')}
						</Text>
						<Text class='mt-1 text-sm text-muted-foreground' web={{element: 'p'}}>
							{mainStore.getTranslation('settings.appearance.streaming_animation_description')}
						</Text>
					</View>
					<View class='grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2'>
						<Each of={each(STREAMING_ANIMATIONS)} key={animation => animation}>
							{animation => (
								<HtmlButton
									class={cx(
										'border-border shrink cursor-pointer rounded-lg border-0 bg-muted/20 p-4 text-left transition-all duration-200 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
										streamingAnimation.value === animation() ? 'bg-primary/5 ring-1 ring-primary/20' : 'hover:ring-1 hover:ring-border'
									)}
									type='button'
									testID={`appearance-animation-${animation()}`}
									onClick={() => {
										streamingAnimation.value = animation();
									}}
									accessibilityState={{pressed: streamingAnimation.value === animation()}}
								>
									<View class='flex items-center gap-2'>
										<Text class='shrink min-w-auto text-sm font-medium text-foreground'>
											{mainStore.getTranslation(`settings.appearance.animation_${animation()}`)}
										</Text>
										<If when={streamingAnimation.value === animation()}>
											<CheckCircle class='ml-auto h-4 w-4 text-primary' accessibilityElementsHidden />
										</If>
									</View>
									<Text class='mt-1 text-xs text-muted-foreground' web={{element: 'p'}}>
										{mainStore.getTranslation(`settings.appearance.animation_${animation()}_description`)}
									</Text>
								</HtmlButton>
							)}
						</Each>
					</View>
					<View class='flex max-w-2xl items-center justify-between gap-4 rounded-lg bg-muted/20 p-4'>
						<View class='shrink min-w-auto block'>
							<ShadLabel class='font-medium text-foreground' for='appearance-remend'>
								<Text class='shrink min-w-auto'>{mainStore.getTranslation('settings.appearance.use_remend')}</Text>
							</ShadLabel>
							<Text class='mt-1 text-xs text-muted-foreground' web={{element: 'p'}}>
								{mainStore.getTranslation('settings.appearance.use_remend_description')}
							</Text>
						</View>
						<ShadSwitch
							id='appearance-remend'
							modelValue={useRemend.value}
							onUpdateModelValue={($value: any) => {
								useRemend.value = $value;
							}}
							testID='appearance-remend'
						/>
					</View>
					<View class='flex max-w-2xl items-center justify-between gap-4 rounded-lg bg-muted/20 p-4'>
						<View class='shrink min-w-auto block'>
							<ShadLabel class='font-medium text-foreground' for='appearance-easter-eggs'>
								<Text class='shrink min-w-auto'>{mainStore.getTranslation('settings.appearance.easter_eggs')}</Text>
							</ShadLabel>
							<Text class='mt-1 text-xs text-muted-foreground' web={{element: 'p'}}>
								{mainStore.getTranslation('settings.appearance.easter_eggs_description')}
							</Text>
						</View>
						<ShadSwitch
							id='appearance-easter-eggs'
							modelValue={easterEggs.value}
							onUpdateModelValue={($value: any) => {
								easterEggs.value = $value;
							}}
							testID='appearance-easter-eggs'
						/>
					</View>
					<If when={easterEggs.value}>
						<View class='flex max-w-2xl items-end gap-4 rounded-lg bg-muted/20 p-4' testID='easter-egg-collection'>
							<Each of={each(CHONKS)} key={kind => kind}>
								{kind => (
									<ChonkCat
										class={cx(kind() === 'le_chonk' ? 'h-8' : 'h-5')}
										kind={kind()}
										display
										asleep
										silhouette={!unref(eggs).found.value.includes(kind())}
									/>
								)}
							</Each>
							<Text class='shrink min-w-auto ml-auto text-xs text-muted-foreground' testID='easter-egg-progress' web={{element: 'p'}}>
								{unref(eggs).familyComplete.value
									? mainStore.getTranslation('easter_eggs.family_complete')
									: mainStore.getTranslation('easter_eggs.progress', {count: String(unref(eggs).foundChonks.value.length)})}
							</Text>
						</View>
					</If>
				</View>
				<View class='block space-y-4'>
					<View class='block'>
						<Text class='font-semibold text-foreground' role='header' accessibilityLevel={3}>
							{mainStore.getTranslation('settings.appearance.themes')}
						</Text>
						<Text class='mt-1 text-sm text-muted-foreground' web={{element: 'p'}}>
							{mainStore.getTranslation('settings.appearance.themes_description')}
						</Text>
					</View>
					<View class='mb-8 flex items-center gap-3'>
						<View class='min-w-0 block flex-1'>
							<View class='block relative'>
								<Search class='absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground' />
								<ShadInput
									class='bg-muted/20 pl-10 focus:bg-background'
									modelValue={searchQuery.value}
									onUpdateModelValue={($value: any) => {
										searchQuery.value = $value;
									}}
									accessibilityLabel={mainStore.getTranslation('settings.appearance.search_themes')}
									placeholder={mainStore.getTranslation('settings.appearance.search_themes')}
								/>
							</View>
						</View>
						<ShadButton
							variant='outline'
							size='icon'
							onClick={themeStore.randomizeTheme}
							disabled={themeStore.isLoadingThemes}
							accessibilityLabel={mainStore.getTranslation('settings.appearance.random_theme')}
							accessibilityHint={mainStore.getTranslation('settings.appearance.random_theme')}
						>
							<Shuffle class='h-4 w-4' accessibilityElementsHidden />
						</ShadButton>
						<ShadButton
							variant='outline'
							size='icon'
							onClick={themeStore.resetTheme}
							accessibilityLabel={mainStore.getTranslation('settings.appearance.reset_theme')}
							accessibilityHint={mainStore.getTranslation('settings.appearance.reset_theme')}
						>
							<RotateCcw class='h-4 w-4' accessibilityElementsHidden />
						</ShadButton>
						<ShadButton
							variant='outline'
							onClick={() => {
								showImportDialog.value = true;
							}}
						>
							<Plus class='h-4 w-4' />
							<Text class='shrink min-w-auto'>{mainStore.getTranslation('settings.appearance.import_theme')}</Text>
						</ShadButton>
					</View>
					<If
						when={themeStore.isLoadingThemes}
						else={
							<View class='block space-y-8'>
								<If when={filteredCustomThemes.value.length > 0}>
									<View class='block space-y-3'>
										<Text class='font-medium text-sm text-muted-foreground' role='header' accessibilityLevel={4}>
											{mainStore.getTranslation('settings.appearance.custom_themes')}
											{' ('}
											{filteredCustomThemes.value.length}
											{') '}
										</Text>
										<View class='grid grid-cols-1 gap-3 sm:grid-cols-2'>
											<Each of={each(filteredCustomThemes.value)} key={theme => theme.url}>
												{theme => (
													<ThemeCard
														theme={theme()}
														isSelected={themeStore.selectedThemeUrl === theme().url}
														mode={themeStore.currentMode}
														canDelete={true}
														onSelect={() => {
															themeStore.selectTheme(theme());
														}}
														onDelete={() => {
															themeStore.removeCustomTheme(theme().url);
														}}
													/>
												)}
											</Each>
										</View>
									</View>
								</If>
								<View class='block space-y-3'>
									<Text class='font-medium text-sm text-muted-foreground' role='header' accessibilityLevel={4}>
										{mainStore.getTranslation('settings.appearance.built_in_themes')}
										{' ('}
										{filteredBuiltInThemes.value.length}
										{') '}
									</Text>
									<View class='grid grid-cols-1 gap-3 sm:grid-cols-2'>
										<Each of={each(filteredBuiltInThemes.value)} key={theme => theme.url}>
											{theme => (
												<ThemeCard
													theme={theme()}
													isSelected={themeStore.selectedThemeUrl === theme().url}
													mode={themeStore.currentMode}
													onSelect={() => {
														themeStore.selectTheme(theme());
													}}
												/>
											)}
										</Each>
									</View>
								</View>
								<If when={filteredBuiltInThemes.value.length === 0 && filteredCustomThemes.value.length === 0 && searchQuery.value}>
									<View class='flex flex-col items-center justify-center py-12 text-center'>
										<Search class='mb-3 h-8 w-8 text-muted-foreground' />
										<Text class='shrink font-medium text-foreground' role='header' accessibilityLevel={4}>
											{mainStore.getTranslation('settings.appearance.no_themes_found')}
										</Text>
										<Text class='shrink mt-1 text-sm text-muted-foreground' web={{element: 'p'}}>
											{mainStore.getTranslation('settings.appearance.try_different_search')}
										</Text>
									</View>
								</If>
							</View>
						}
					>
						<View class='grid gap-3 sm:grid-cols-2'>
							<Each of={each(6)} key={i => i}>
								{i => <ShadSkeleton class='h-[72px] rounded-lg' />}
							</Each>
						</View>
					</If>
					<View class='flex items-center justify-center gap-1 border-t border-border/50 pt-6 text-sm text-muted-foreground'>
						<Text class='shrink min-w-auto'>{mainStore.getTranslation('settings.appearance.themes_powered_by')}</Text>
						<HtmlA
							class='shrink min-w-auto ml-1 inline-flex items-center font-medium text-primary hover:underline'
							href='https://tweakcn.com'
							target='_blank'
							rel='noopener noreferrer'
						>
							<Text class='shrink min-w-auto'>tweakcn.com</Text>
							<ExternalLink class='ml-1 h-3 w-3' />
						</HtmlA>
					</View>
				</View>
			</View>
			<ImportThemeDialog
				open={showImportDialog.value}
				onUpdateOpen={($value: any) => {
					showImportDialog.value = $value;
				}}
			/>
		</SettingsPage>
	);
}
