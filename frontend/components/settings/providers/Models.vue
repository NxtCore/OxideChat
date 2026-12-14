<template>
	<SettingsProvidersSection :title="t('setup.models_title')" :description="t('setup.models_description')">
		<div role="radiogroup" class="grid gap-3 sm:grid-cols-2">
			<SettingsProvidersChoice :selected="!setup.form.fixedModels" :icon="RefreshCw" :title="t('setup.models_discover')" :description="t('setup.models_discover_hint')" data-testid="provider-models-discover" @select="setup.form.fixedModels = false" />
			<SettingsProvidersChoice :selected="setup.form.fixedModels" :icon="ListChecks" :title="t('models_fixed')" :description="t('models_fixed_hint')" data-testid="provider-models-fixed" @select="setup.form.fixedModels = true" />
		</div>
		<SettingsProviderModelsEditor v-if="setup.form.fixedModels" v-model="setup.form.models" />
		<p v-else-if="setup.testResult?.success && setup.testResult.endpoint_checked" class="text-sm text-muted-foreground" data-testid="provider-models-found">
			{{ store.getTranslation('settings.providers.test_success', {count: setup.testResult.models_found}) }}
		</p>
	</SettingsProvidersSection>
</template>

<script setup lang="ts">
import {ListChecks, RefreshCw} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import type {ProviderSetup} from '~/composables/useProviderSetup';

defineProps<{setup: ProviderSetup}>();
const store = useMainStore();
const t = (key: string) => store.getTranslation(`settings.providers.${key}`);
</script>
