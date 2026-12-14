<template>
	<SettingsProvidersSection :title="t('tab_catalog')">
		<ShadInput v-model="search" type="text" :placeholder="t('catalog_search')" :aria-label="t('catalog_search')" />
		<div v-if="loading" class="flex items-center justify-center py-8 text-muted-foreground">
			<Loader2 class="h-5 w-5 animate-spin" />
		</div>
		<p v-else-if="models.length === 0" class="py-8 text-center text-sm text-muted-foreground">{{ t('catalog_empty') }}</p>
		<div v-else class="-mx-5 -mb-5 divide-y divide-border border-t border-border">
			<div v-for="model in models" :key="model.id" class="flex items-center justify-between gap-3 px-5 py-2.5" :class="model.availability_state === 'USER_UNAVAILABLE' ? 'opacity-60' : ''">
				<div class="min-w-0">
					<p class="truncate text-sm font-medium">{{ model.display_name }}</p>
					<p class="truncate font-mono text-xs text-muted-foreground">{{ model.gateway_model_id }}</p>
				</div>
				<span v-if="model.availability_state === 'USER_UNAVAILABLE'" class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{{ t('catalog_disabled_key') }}</span>
				<span v-else class="shrink-0 rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success">{{ t('catalog_available') }}</span>
			</div>
		</div>
	</SettingsProvidersSection>
</template>

<script setup lang="ts">
import {Loader2} from 'lucide-vue-next';
import {refDebounced} from '@vueuse/core';
import {useMainStore} from '~/stores';

const props = defineProps<{providerId: string}>();
const store = useMainStore();
const t = (key: string) => store.getTranslation(`settings.providers.${key}`);
const search = ref('');
const query = refDebounced(search, 500);
const models = ref<any[]>([]);
const loading = ref(false);

watch(
	query,
	async value => {
		loading.value = true;
		try {
			models.value = (await providerCatalog(props.providerId, {page: '1', size: '50', query: value}))?.items ?? [];
		} catch (e) {
			console.error('Failed to load catalog:', e);
		} finally {
			loading.value = false;
		}
	},
	{immediate: true},
);
</script>
