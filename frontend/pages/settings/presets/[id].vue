<template>
	<SettingsPresetsEditor />
</template>

<script setup lang="ts">
definePageMeta({
	titleKey: 'settings.tabs.presets',
	titleFallback: 'Preset',key: route => route.fullPath});
</script>
