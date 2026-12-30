<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.appearance', titleFallback: 'Appearance'});

import {ref, computed, onMounted, watch} from 'vue';
import {useThemeStore, type ThemeSnapshot} from '~/stores/theme';
import {useMainStore} from '~/stores';
import {usePreferencesStore} from '~/stores/preferencesStore';

import ThemeCard from '~/components/themes/ThemeCard.vue';
import ChonkCat from '~/components/chat/ChonkCat.vue';
import {CHONKS} from '~/utils/easterEggs';
import ImportThemeDialog from '~/components/themes/ImportThemeDialog.vue';
import type {ThemePreference} from '~/lib/apply-theme';
import type {Language} from '~/types/generated/Language';
import type {StreamingAnimation} from '~/types/chat';
import type {ChatStyle} from '~/types/generated/ChatStyle';
import {CHAT_STYLES} from '~/composables/useChatStyle';
import {STREAMING_ANIMATIONS} from '~/composables/useStreamAnimation';
import {Sun, Moon, Monitor, Shuffle, Plus, RotateCcw, ExternalLink, Search, CheckCircle} from 'lucide-vue-next';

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

type ChatDisplay = {chatStyle: ChatStyle; streamingAnimation: StreamingAnimation; useRemend: boolean; easterEggs: boolean};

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
	restore: ({language: savedLanguage, chatStyle: savedChatStyle, streamingAnimation: savedAnimation, useRemend: savedRemend, easterEggs: savedEasterEggs, ...saved}) => {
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
</script>

<template>
	<SettingsPage :title="mainStore.getTranslation('settings.appearance.title')" :description="mainStore.getTranslation('settings.appearance.description')" :form="settingsForm">
		<div class="space-y-8">
			<div class="space-y-4">
				<div>
					<h3 class="font-semibold text-foreground">{{ mainStore.getTranslation('settings.appearance.language') }}</h3>
					<p class="mt-1 text-sm text-muted-foreground">{{ mainStore.getTranslation('settings.appearance.language_description') }}</p>
				</div>
				<ShadSelect v-model="languageChoice">
					<ShadSelectTrigger class="w-full max-w-xs" data-testid="appearance-language" :aria-label="mainStore.getTranslation('settings.appearance.language')">
						<ShadSelectValue />
					</ShadSelectTrigger>
					<ShadSelectContent>
						<ShadSelectItem :value="DEFAULT_LANGUAGE">{{ mainStore.getTranslation('settings.appearance.language_default') }}</ShadSelectItem>
						<ShadSelectItem v-for="code in languages" :key="code" :value="code" :data-testid="`appearance-language-${code}`">
							{{ mainStore.getTranslation(`settings.appearance.language_${code}`) }}
						</ShadSelectItem>
					</ShadSelectContent>
				</ShadSelect>
			</div>

			<div class="space-y-4">
				<div>
					<h3 class="font-semibold text-foreground">{{ mainStore.getTranslation('settings.appearance.display_mode') }}</h3>
					<p class="mt-1 text-sm text-muted-foreground">{{ mainStore.getTranslation('settings.appearance.display_mode_description') }}</p>
				</div>

				<div class="grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-3">
					<button
						v-for="mode in modes"
						:key="mode.value"
						type="button"
						:aria-pressed="themeStore.modePreference === mode.value"
						class="cursor-pointer rounded-lg border-0 bg-muted/20 p-4 text-left transition-all duration-200 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						:class="themeStore.modePreference === mode.value ? 'bg-primary/5 ring-1 ring-primary/20' : 'hover:ring-1 hover:ring-border'"
						:data-testid="`appearance-mode-${mode.value}`"
						@click="themeStore.setMode(mode.value)"
					>
						<div class="flex items-center gap-3">
							<div class="flex h-8 w-8 items-center justify-center rounded-full bg-background">
								<component :is="mode.icon" class="h-4 w-4 text-foreground" aria-hidden="true" />
							</div>
							<div class="flex-1">
								<div class="flex items-center gap-2">
									<span class="text-sm font-medium text-foreground">{{ mainStore.getTranslation(mode.label) }}</span>
									<CheckCircle v-if="themeStore.modePreference === mode.value" class="ml-auto h-4 w-4 text-primary" aria-hidden="true" />
								</div>
							</div>
						</div>
					</button>
				</div>
			</div>

			<div class="space-y-4">
				<div>
					<h3 class="font-semibold text-foreground">{{ mainStore.getTranslation('settings.appearance.chat_style') }}</h3>
					<p class="mt-1 text-sm text-muted-foreground">{{ mainStore.getTranslation('settings.appearance.chat_style_description') }}</p>
				</div>

				<div class="grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-3">
					<button
						v-for="style in CHAT_STYLES"
						:key="style"
						type="button"
						:aria-pressed="chatStyle === style"
						class="cursor-pointer rounded-lg border-0 bg-muted/20 p-4 text-left transition-all duration-200 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						:class="chatStyle === style ? 'bg-primary/5 ring-1 ring-primary/20' : 'hover:ring-1 hover:ring-border'"
						:data-testid="`appearance-chat-style-${style}`"
						@click="chatStyle = style"
					>
						<div class="flex items-center gap-2">
							<span class="text-sm font-medium text-foreground">{{ mainStore.getTranslation(`settings.appearance.chat_style_${style}`) }}</span>
							<CheckCircle v-if="chatStyle === style" class="ml-auto h-4 w-4 text-primary" aria-hidden="true" />
						</div>
						<p class="mt-1 text-xs text-muted-foreground">{{ mainStore.getTranslation(`settings.appearance.chat_style_${style}_description`) }}</p>
					</button>
				</div>
			</div>

			<div class="space-y-4">
				<div>
					<h3 class="font-semibold text-foreground">{{ mainStore.getTranslation('settings.appearance.streaming_animation') }}</h3>
					<p class="mt-1 text-sm text-muted-foreground">{{ mainStore.getTranslation('settings.appearance.streaming_animation_description') }}</p>
				</div>

				<div class="grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
					<button
						v-for="animation in STREAMING_ANIMATIONS"
						:key="animation"
						type="button"
						:aria-pressed="streamingAnimation === animation"
						class="cursor-pointer rounded-lg border-0 bg-muted/20 p-4 text-left transition-all duration-200 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						:class="streamingAnimation === animation ? 'bg-primary/5 ring-1 ring-primary/20' : 'hover:ring-1 hover:ring-border'"
						:data-testid="`appearance-animation-${animation}`"
						@click="streamingAnimation = animation"
					>
						<div class="flex items-center gap-2">
							<span class="text-sm font-medium text-foreground">{{ mainStore.getTranslation(`settings.appearance.animation_${animation}`) }}</span>
							<CheckCircle v-if="streamingAnimation === animation" class="ml-auto h-4 w-4 text-primary" aria-hidden="true" />
						</div>
						<p class="mt-1 text-xs text-muted-foreground">{{ mainStore.getTranslation(`settings.appearance.animation_${animation}_description`) }}</p>
					</button>
				</div>

				<div class="flex max-w-2xl items-center justify-between gap-4 rounded-lg bg-muted/20 p-4">
					<div>
						<ShadLabel for="appearance-remend" class="font-medium text-foreground">{{ mainStore.getTranslation('settings.appearance.use_remend') }}</ShadLabel>
						<p class="mt-1 text-xs text-muted-foreground">{{ mainStore.getTranslation('settings.appearance.use_remend_description') }}</p>
					</div>
					<ShadSwitch id="appearance-remend" v-model="useRemend" data-testid="appearance-remend" />
				</div>

				<div class="flex max-w-2xl items-center justify-between gap-4 rounded-lg bg-muted/20 p-4">
					<div>
						<ShadLabel for="appearance-easter-eggs" class="font-medium text-foreground">{{ mainStore.getTranslation('settings.appearance.easter_eggs') }}</ShadLabel>
						<p class="mt-1 text-xs text-muted-foreground">{{ mainStore.getTranslation('settings.appearance.easter_eggs_description') }}</p>
					</div>
					<ShadSwitch id="appearance-easter-eggs" v-model="easterEggs" data-testid="appearance-easter-eggs" />
				</div>

				<div v-if="easterEggs" class="flex max-w-2xl items-end gap-4 rounded-lg bg-muted/20 p-4" data-testid="easter-egg-collection">
					<ChonkCat v-for="kind in CHONKS" :key="kind" :kind="kind" display asleep :silhouette="!eggs.found.value.includes(kind)" :class="kind === 'le_chonk' ? 'h-8' : 'h-5'" />
					<p class="ml-auto text-xs text-muted-foreground" data-testid="easter-egg-progress">
						{{ eggs.familyComplete.value ? mainStore.getTranslation('easter_eggs.family_complete') : mainStore.getTranslation('easter_eggs.progress', {count: String(eggs.foundChonks.value.length)}) }}
					</p>
				</div>
			</div>

			<div class="space-y-4">
				<div>
					<h3 class="font-semibold text-foreground">{{ mainStore.getTranslation('settings.appearance.themes') }}</h3>
					<p class="mt-1 text-sm text-muted-foreground">{{ mainStore.getTranslation('settings.appearance.themes_description') }}</p>
				</div>

				<div class="mb-8 flex items-center gap-3">
					<div class="flex-1">
						<div class="relative">
							<Search class="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
							<ShadInput
								v-model="searchQuery"
								:aria-label="mainStore.getTranslation('settings.appearance.search_themes')"
								:placeholder="mainStore.getTranslation('settings.appearance.search_themes')"
								class="bg-muted/20 pl-10 focus:bg-background"
							/>
						</div>
					</div>
					<ShadButton
						variant="outline"
						size="icon"
						@click="themeStore.randomizeTheme"
						:disabled="themeStore.isLoadingThemes"
						:aria-label="mainStore.getTranslation('settings.appearance.random_theme')"
						:title="mainStore.getTranslation('settings.appearance.random_theme')"
					>
						<Shuffle class="h-4 w-4" aria-hidden="true" />
					</ShadButton>
					<ShadButton
						variant="outline"
						size="icon"
						@click="themeStore.resetTheme"
						:aria-label="mainStore.getTranslation('settings.appearance.reset_theme')"
						:title="mainStore.getTranslation('settings.appearance.reset_theme')"
					>
						<RotateCcw class="h-4 w-4" aria-hidden="true" />
					</ShadButton>
					<ShadButton variant="outline" @click="showImportDialog = true">
						<Plus class="h-4 w-4" />
						{{ mainStore.getTranslation('settings.appearance.import_theme') }}
					</ShadButton>
				</div>

				<div v-if="themeStore.isLoadingThemes" class="grid gap-3 sm:grid-cols-2">
					<ShadSkeleton v-for="i in 6" :key="i" class="h-[72px] rounded-lg" />
				</div>

				<div v-else class="space-y-8">
					<div v-if="filteredCustomThemes.length > 0" class="space-y-3">
						<h4 class="font-medium text-sm text-muted-foreground">
							{{ mainStore.getTranslation('settings.appearance.custom_themes') }} ({{ filteredCustomThemes.length }})
						</h4>
						<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<ThemeCard
								v-for="theme in filteredCustomThemes"
								:key="theme.url"
								:theme="theme"
								:is-selected="themeStore.selectedThemeUrl === theme.url"
								:mode="themeStore.currentMode"
								:can-delete="true"
								@select="themeStore.selectTheme(theme)"
								@delete="themeStore.removeCustomTheme(theme.url)"
							/>
						</div>
					</div>

					<div class="space-y-3">
						<h4 class="font-medium text-sm text-muted-foreground">
							{{ mainStore.getTranslation('settings.appearance.built_in_themes') }} ({{ filteredBuiltInThemes.length }})
						</h4>
						<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
							<ThemeCard
								v-for="theme in filteredBuiltInThemes"
								:key="theme.url"
								:theme="theme"
								:is-selected="themeStore.selectedThemeUrl === theme.url"
								:mode="themeStore.currentMode"
								@select="themeStore.selectTheme(theme)"
							/>
						</div>
					</div>

					<div
						v-if="filteredBuiltInThemes.length === 0 && filteredCustomThemes.length === 0 && searchQuery"
						class="flex flex-col items-center justify-center py-12 text-center"
					>
						<Search class="mb-3 h-8 w-8 text-muted-foreground" />
						<h4 class="font-medium text-foreground">{{ mainStore.getTranslation('settings.appearance.no_themes_found') }}</h4>
						<p class="mt-1 text-sm text-muted-foreground">{{ mainStore.getTranslation('settings.appearance.try_different_search') }}</p>
					</div>
				</div>

				<div class="flex items-center justify-center gap-1 border-t border-border/50 pt-6 text-sm text-muted-foreground">
					{{ mainStore.getTranslation('settings.appearance.themes_powered_by') }}
					<a
						href="https://tweakcn.com"
						target="_blank"
						rel="noopener noreferrer"
						class="ml-1 inline-flex items-center font-medium text-primary hover:underline"
					>
						tweakcn.com
						<ExternalLink class="ml-1 h-3 w-3" />
					</a>
				</div>
			</div>
		</div>

		<ImportThemeDialog v-model:open="showImportDialog" />
	</SettingsPage>
</template>
