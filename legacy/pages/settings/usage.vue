<template>
	<SettingsPage>
		<SettingsAnalyticsDashboard :is-admin="false" />
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.analytics.my_usage', titleFallback: 'My Usage'});
</script>
