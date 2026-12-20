<template>
	<div class="w-full">
		<SettingsAnalyticsDashboard :is-admin="false" />
	</div>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'developer.nav.usage', titleFallback: 'Usage'});
</script>
