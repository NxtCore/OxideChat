<template>
	<SettingsKnowledgeEditor />
</template>

<script setup lang="ts">
definePageMeta({
	titleKey: 'settings.tabs.knowledge',
	titleFallback: 'Knowledge Source',key: route => route.fullPath});
</script>
