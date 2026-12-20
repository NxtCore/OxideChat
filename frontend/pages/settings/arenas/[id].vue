<template>
	<SettingsPresetsEditor arena />
</template>

<script setup lang="ts">
definePageMeta({
	titleKey: 'settings.tabs.arenas',
	titleFallback: 'Arena',key: route => route.fullPath});
</script>
