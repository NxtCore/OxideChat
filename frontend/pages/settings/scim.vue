<template>
	<SettingsPage :title="t('title')" :description="t('description')">
		<SettingsListSkeleton v-if="loading" :icon="false" :rows="2" />
		<div v-else class="space-y-6">
			<div class="space-y-2 rounded-lg border border-border bg-card p-4">
				<p class="text-sm font-medium text-foreground">{{ t('base_url') }}</p>
				<div class="flex items-center gap-2">
					<code class="min-w-0 flex-1 break-all rounded-md bg-muted/40 px-3 py-2 font-mono text-sm" data-testid="scim-base-url">{{ baseUrl }}</code>
					<ShadButton variant="outline" size="sm" :aria-label="t('copy_base_url')" :title="t('copy_base_url')" @click="copy(baseUrl)"><Copy class="h-4 w-4" /></ShadButton>
				</div>
				<p class="text-xs text-muted-foreground">{{ t('base_url_hint') }}</p>
				<p class="text-xs text-muted-foreground" data-testid="scim-groups-hint">{{ t('groups_hint') }}</p>
			</div>

			<div v-if="secret" class="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-4">
				<p class="text-sm font-medium text-foreground">{{ t('secret_title') }}</p>
				<div class="flex items-start gap-2">
					<code class="min-w-0 flex-1 break-all font-mono text-sm" data-testid="scim-token-secret">{{ secret }}</code>
					<ShadButton variant="outline" size="sm" :aria-label="t('copy_secret')" :title="t('copy_secret')" @click="copy(secret)"><Copy class="h-4 w-4" /></ShadButton>
				</div>
				<p class="text-xs text-muted-foreground">{{ t('secret_hint') }}</p>
			</div>

			<p v-if="providers.length === 0" class="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground" data-testid="scim-no-providers">{{ t('no_providers') }}</p>
			<form v-else class="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card p-4" @submit.prevent="create">
				<div class="min-w-48 flex-1 space-y-1">
					<ShadLabel for="scim-token-name">{{ t('name') }}</ShadLabel>
					<ShadInput id="scim-token-name" v-model="name" maxlength="100" data-testid="scim-token-name" />
				</div>
				<div class="space-y-1">
					<ShadLabel>{{ t('provider') }}</ShadLabel>
					<ShadSelect v-model="providerId">
						<ShadSelectTrigger class="w-56" data-testid="scim-token-provider"><ShadSelectValue /></ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem v-for="provider in providers" :key="provider.id" :value="provider.id">{{ provider.name }}</ShadSelectItem>
						</ShadSelectContent>
					</ShadSelect>
				</div>
				<ShadButton type="submit" :disabled="creating || !name.trim() || !providerId" data-testid="scim-token-create">
					<Loader2 v-if="creating" class="h-4 w-4 animate-spin" />
					{{ t('create') }}
				</ShadButton>
			</form>

			<p v-if="tokens.length === 0" class="text-sm text-muted-foreground">{{ t('empty') }}</p>
			<div v-for="token in tokens" :key="token.id" class="flex items-center justify-between gap-4 rounded-lg border border-border bg-card p-4" data-testid="scim-token-row">
				<div class="min-w-0">
					<p class="text-sm font-medium text-foreground">{{ token.name }} <span class="font-mono text-xs text-muted-foreground">…{{ token.last_four }}</span></p>
					<p class="mt-0.5 text-xs text-muted-foreground">
						{{ token.provider.name }} · {{ t('created') }}: {{ store.formatDate(token.created_at, 'L LT') }} ·
						{{ t('last_used') }}: {{ token.last_used_at ? store.formatDate(token.last_used_at, 'L LT') : t('never') }}
					</p>
				</div>
				<ShadButton variant="outline" size="sm" data-testid="scim-token-revoke" @click="revoking = token">{{ t('revoke') }}</ShadButton>
			</div>
		</div>

		<ShadDialog :open="revoking !== null" @update:open="value => !value && (revoking = null)">
			<ShadDialogContent class="sm:max-w-[420px]">
				<ShadDialogHeader>
					<ShadDialogTitle>{{ t('revoke') }}</ShadDialogTitle>
					<ShadDialogDescription>{{ t('revoke_confirm', {name: revoking?.name ?? ''}) }}</ShadDialogDescription>
				</ShadDialogHeader>
				<ShadDialogFooter>
					<ShadButton variant="outline" @click="revoking = null">{{ store.getTranslation('common.cancel') }}</ShadButton>
					<ShadButton variant="destructive" data-testid="scim-token-revoke-confirm" @click="revoke">{{ t('revoke') }}</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.scim', titleFallback: 'SCIM'});

import {Copy, Loader2} from 'lucide-vue-next';
import {onMounted, ref} from 'vue';
import {useMainStore} from '@/stores';
import type {ScimProviderSummary} from '~/types/generated/ScimProviderSummary';
import type {ScimTokenResponse} from '~/types/generated/ScimTokenResponse';

const store = useMainStore();
const t = (key: string, params?: Record<string, string>) => store.getTranslation(`settings.scim.${key}`, params);

const baseUrl = new URL('/api/v1/scim/v2', useRuntimeConfig().public.baseURL || window.location.origin).toString();
const tokens = ref<ScimTokenResponse[]>([]);
const providers = ref<ScimProviderSummary[]>([]);
const loading = ref(true);
const name = ref('');
const providerId = ref('');
const creating = ref(false);
const secret = ref('');
const revoking = ref<ScimTokenResponse | null>(null);

async function copy(value: string) {
	await navigator.clipboard.writeText(value);
	store.toast(store.getTranslation('common.copied'), {type: 'success'});
}

async function create() {
	creating.value = true;
	try {
		const created = await createScimToken({name: name.value.trim(), provider_id: providerId.value});
		tokens.value = [created.token, ...tokens.value];
		secret.value = created.secret;
		name.value = '';
	} catch (e: any) {
		store.toast(t('create_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		creating.value = false;
	}
}

async function revoke() {
	const token = revoking.value;
	if (!token) return;
	revoking.value = null;
	try {
		await revokeScimToken(token.id);
		tokens.value = tokens.value.filter(item => item.id !== token.id);
		store.toast(t('revoked'), {type: 'success'});
	} catch (e: any) {
		store.toast(t('revoke_error'), {type: 'error', description: errorMessage(e, '')});
	}
}

onMounted(async () => {
	try {
		const response = await scimTokens();
		tokens.value = response.tokens.filter(token => !token.revoked_at);
		providers.value = response.providers;
		providerId.value = response.providers[0]?.id ?? '';
	} catch (e: any) {
		store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		loading.value = false;
	}
});
</script>
