<template>
	<div class="space-y-5">
		<SettingsProvidersSection v-if="setup.cloud" :title="t(`cloud.${setup.cloud.key}`)" :description="t(`cloud.${setup.cloud.key}_hint`)" data-testid="provider-cloud-fields">
			<div class="grid gap-4 sm:grid-cols-2">
				<div v-for="field in setup.cloud.fields" :key="field.key" class="space-y-1.5">
					<ShadLabel :for="`provider-cloud-${field.key}`">{{ t(`cloud.field_${field.key}`) }}</ShadLabel>
					<ShadSelect v-if="field.options" v-model="setup.cloudValues[field.key]">
						<ShadSelectTrigger :id="`provider-cloud-${field.key}`" class="w-full" :data-testid="`provider-cloud-${field.key}`">
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem v-for="option in field.options" :key="option" :value="option">{{ t(`cloud.${field.key}_${option}`) }}</ShadSelectItem>
						</ShadSelectContent>
					</ShadSelect>
					<ShadInput
						v-else
						:id="`provider-cloud-${field.key}`"
						v-model="setup.cloudValues[field.key]"
						type="text"
						class="font-mono text-xs"
						:placeholder="field.placeholder"
						:data-testid="`provider-cloud-${field.key}`"
					/>
				</div>
			</div>
			<p class="text-xs text-muted-foreground">{{ t('cloud.fields_hint') }}</p>
		</SettingsProvidersSection>

		<SettingsProvidersSection :title="t('setup.where_title')" :description="setup.editableEndpoint ? t('setup.where_description') : undefined">
			<div class="grid gap-4 sm:grid-cols-2">
				<div class="space-y-1.5">
					<ShadLabel for="provider-name">{{ t('name') }}</ShadLabel>
					<ShadInput id="provider-name" v-model="setup.form.name" type="text" :placeholder="setup.hosted?.name" />
					<p class="text-xs text-muted-foreground">{{ t('setup.name_hint') }}</p>
				</div>
				<div v-if="setup.hosted?.regions" class="space-y-1.5">
					<ShadLabel for="provider-region">{{ t('region') }}</ShadLabel>
					<ShadSelect v-model="setup.form.baseUrl">
						<ShadSelectTrigger id="provider-region" class="w-full" data-testid="provider-region">
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem v-for="region in setup.hosted.regions" :key="region.key" :value="region.baseUrl">{{ t(`region_${region.key}`) }}</ShadSelectItem>
						</ShadSelectContent>
					</ShadSelect>
				</div>
				<div v-else-if="setup.editableEndpoint" class="space-y-1.5">
					<ShadLabel for="base-url">{{ t('base_url') }}</ShadLabel>
					<ShadInput id="base-url" v-model="setup.form.baseUrl" type="text" class="font-mono text-xs" placeholder="https://api.example.com" />
					<p class="text-xs text-muted-foreground">{{ t('setup.base_url_hint') }}</p>
				</div>
			</div>
			<div v-if="setup.editableEndpoint" class="space-y-1.5">
				<ShadLabel for="provider-kind">{{ t('kind') }}</ShadLabel>
				<ShadSelect v-model="setup.form.kind">
					<ShadSelectTrigger id="provider-kind" class="w-full" data-testid="provider-kind">
						<ShadSelectValue />
					</ShadSelectTrigger>
					<ShadSelectContent>
						<ShadSelectItem v-for="kind in CUSTOM_KINDS" :key="kind" :value="kind">{{ t(`kind_${kind}`) }}</ShadSelectItem>
					</ShadSelectContent>
				</ShadSelect>
				<p class="text-xs text-muted-foreground">{{ t('kind_hint') }}</p>
			</div>
		</SettingsProvidersSection>

		<SettingsProvidersSection :title="t('setup.auth_title')">
			<div v-if="setup.editableEndpoint" role="radiogroup" class="grid gap-3 sm:grid-cols-2">
				<SettingsProvidersChoice :selected="!setup.form.googleAuth" :icon="KeyRound" :title="t('api_key')" :description="t('setup.auth_key')" data-testid="provider-auth-key" @select="setup.form.googleAuth = false" />
				<SettingsProvidersChoice :selected="setup.form.googleAuth" :icon="ShieldCheck" :title="t('google_auth')" :description="t('setup.auth_google')" data-testid="provider-google-auth" @select="setup.form.googleAuth = true" />
			</div>
			<p v-if="setup.form.googleAuth" class="text-xs text-muted-foreground">{{ t('google_auth_hint') }}</p>
			<div v-else class="space-y-1.5">
				<ShadLabel for="api-key">{{ t('api_key') }}</ShadLabel>
				<ShadInput id="api-key" v-model="setup.form.apiKey" type="password" autocomplete="off" :placeholder="setup.existing?.has_api_key ? '••••••••' : setup.hosted?.keyFormat ? `${setup.hosted.keyFormat}…` : t('api_key_placeholder')" />
				<p class="text-xs text-muted-foreground">{{ t(setup.existing ? 'setup.api_key_keep' : 'api_key_hint') }}</p>
			</div>
		</SettingsProvidersSection>

		<SettingsProvidersSection v-if="setup.editableEndpoint" :title="t('vendor')" :description="t('vendor_hint')">
			<SettingsProvidersVendorPicker :setup="setup" />
		</SettingsProvidersSection>
	</div>
</template>

<script setup lang="ts">
import {KeyRound, ShieldCheck} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {CUSTOM_KINDS, type ProviderSetup} from '~/composables/useProviderSetup';

defineProps<{setup: ProviderSetup}>();
const store = useMainStore();
const t = (key: string) => store.getTranslation(`settings.providers.${key}`);
</script>
