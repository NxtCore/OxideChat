<template>
	<SettingsGuardEditor />
</template>

<script setup lang="ts">
definePageMeta({
	titleKey: 'settings.tabs.guardrails',
	titleFallback: 'Guardrail Rule',key: route => route.fullPath});
</script>
