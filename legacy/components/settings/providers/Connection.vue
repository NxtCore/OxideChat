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
				<SettingsProvidersChoice :selected="!setup.form.googleAuth && !setup.form.awsAuth" :icon="KeyRound" :title="t(setup.kind === 'BEDROCK' ? 'bedrock_api_key' : 'api_key')" :description="t('setup.auth_key')" data-testid="provider-auth-key" @select="setup.form.googleAuth = false; setup.form.awsAuth = false" />
				<SettingsProvidersChoice v-if="setup.kind === 'BEDROCK'" :selected="setup.form.awsAuth" :icon="ShieldCheck" :title="t('aws_keys')" :description="t('setup.auth_aws')" data-testid="provider-aws-auth" @select="setup.form.awsAuth = true" />
				<SettingsProvidersChoice v-else :selected="setup.form.googleAuth" :icon="ShieldCheck" :title="t('google_auth')" :description="t('setup.auth_google')" data-testid="provider-google-auth" @select="setup.form.googleAuth = true" />
			</div>
			<div v-if="setup.form.awsAuth" class="space-y-3" data-testid="provider-aws-fields">
				<div class="grid gap-4 sm:grid-cols-3">
					<div class="space-y-1.5">
						<ShadLabel for="aws-region">{{ t('aws_region') }}</ShadLabel>
						<ShadInput id="aws-region" v-model="setup.form.awsRegion" type="text" class="font-mono text-xs" placeholder="eu-central-1" data-testid="provider-aws-region" />
					</div>
					<div class="space-y-1.5">
						<ShadLabel for="aws-key-id">{{ t('aws_access_key_id') }}</ShadLabel>
						<ShadInput id="aws-key-id" v-model="setup.form.awsKeyId" type="text" autocomplete="off" class="font-mono text-xs" :placeholder="setup.existing?.aws ? '••••••••' : 'AKIA…'" data-testid="provider-aws-key-id" />
					</div>
					<div class="space-y-1.5">
						<ShadLabel for="aws-secret">{{ t('aws_secret_access_key') }}</ShadLabel>
						<ShadInput id="aws-secret" v-model="setup.form.awsSecret" type="password" autocomplete="off" :placeholder="setup.existing?.aws ? '••••••••' : ''" data-testid="provider-aws-secret" />
					</div>
				</div>
				<p v-if="setup.existing?.aws" class="text-xs text-muted-foreground" data-testid="provider-aws-stored">{{ store.getTranslation('settings.providers.aws_stored', {region: setup.existing.aws.region}) }}</p>
				<p v-else class="text-xs text-muted-foreground">{{ t('aws_hint') }}</p>
			</div>
			<p v-else-if="setup.form.googleAuth" class="text-xs text-muted-foreground">{{ t('google_auth_hint') }}</p>
			<div v-else class="space-y-1.5">
				<ShadLabel for="api-key">{{ t('api_key') }}</ShadLabel>
				<ShadInput id="api-key" v-model="setup.form.apiKey" type="password" autocomplete="off" :placeholder="setup.existing?.has_api_key ? '••••••••' : setup.hosted?.keyFormat ? `${setup.hosted.keyFormat}…` : t('api_key_placeholder')" />
				<p class="text-xs text-muted-foreground">{{ t(setup.replacingAws ? 'setup.bedrock_key_required' : setup.existing?.has_api_key ? 'setup.api_key_keep' : 'api_key_hint') }}</p>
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
