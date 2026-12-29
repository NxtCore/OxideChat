<script setup lang="ts">
import type { FetchedTheme } from '~/types/chat';
import { extractThemeColors } from '~/lib/theme-utils';
import { useMainStore } from '~/stores';
import { Trash2, AlertCircle } from 'lucide-vue-next';

const store = useMainStore();

const props = defineProps<{
	theme: FetchedTheme;
	isSelected: boolean;
	mode: 'light' | 'dark';
	canDelete?: boolean;
}>();

const emit = defineEmits<{
	(e: 'select'): void;
	(e: 'delete'): void;
}>();

const name = computed(() => props.theme.name || store.getTranslation('settings.appearance.custom_theme'));
const colors = computed(() => {
	if (props.theme.error) return [];
	return extractThemeColors(props.theme.preset.cssVars, props.mode);
});
</script>

<template>
	<div
		class="relative group rounded-lg border-2 transition-all hover:shadow-md focus-within:ring-2 focus-within:ring-ring"
		:class="{
			'border-primary bg-primary/5': isSelected,
			'border-border hover:border-primary/50': !isSelected,
			'opacity-60': theme.error,
		}"
	>
		<button
			type="button"
			:aria-pressed="isSelected"
			class="block w-full cursor-pointer rounded-md p-3 text-left focus-visible:outline-none"
			@click="emit('select')"
		>
			<div class="mb-2 flex items-center justify-between pr-7">
				<span class="truncate text-sm font-medium">{{ name }}</span>
				<AlertCircle v-if="theme.error" class="h-4 w-4 text-destructive" aria-hidden="true" />
			</div>

			<div v-if="theme.error" class="truncate text-xs text-destructive">
				{{ store.getTranslation('settings.appearance.theme_load_failed') }}
			</div>

			<div v-else class="flex gap-1" aria-hidden="true">
				<div
					v-for="(color, index) in colors"
					:key="index"
					class="h-6 w-6 rounded-md border border-border/50"
					:style="{ backgroundColor: color }"
				/>
			</div>
		</button>

		<button
			v-if="canDelete"
			type="button"
			:aria-label="`${store.getTranslation('common.delete')} ${name}`"
			class="absolute top-2 right-2 z-10 inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
			@click="emit('delete')"
		>
			<Trash2 class="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
		</button>
	</div>
</template>
