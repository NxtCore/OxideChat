<template>
	<div class="w-full space-y-4">
		<div>
			<h2 class="text-lg font-semibold text-foreground">{{ store.getTranslation('developer.endpoints.title') }}</h2>
			<p class="text-sm text-muted-foreground">{{ store.getTranslation('developer.endpoints.hint') }}</p>
		</div>
		<DeveloperEndpoints routes />
	</div>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'developer.endpoints.title', titleFallback: 'Endpoints'});

import {useMainStore} from '@/stores';

const store = useMainStore();
</script>
