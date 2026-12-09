<template>
	<div class="flex flex-1 flex-col px-3 py-2" :class="form?.isDirty ? 'max-lg:pb-20' : ''">
		<SettingsPageHeader v-if="title" :title="title" :description="description">
			<template v-if="$slots.leading" #leading><slot name="leading" /></template>
			<template v-if="$slots.actions" #actions><slot name="actions" /></template>
		</SettingsPageHeader>

		<div class="w-full flex-1">
			<slot />
		</div>

		<SettingsSaveBar v-if="form" :form="form" />
	</div>
</template>

<script setup lang="ts">
import type {SettingsForm} from '~/composables/useSettingsForm';

withDefaults(defineProps<{title?: string; description?: string; form?: SettingsForm}>(), {
	title: undefined,
	description: undefined,
	form: undefined,
});
</script>
