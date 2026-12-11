<template>
	<div class="space-y-2 rounded-md border border-border p-2" data-testid="mcp-oauth-fields">
		<label class="flex items-center gap-2 text-sm text-foreground">
			<ShadSwitch v-model="model.enabled" data-testid="mcp-oauth-enabled" />
			{{ store.getTranslation('mcp.oauth.enabled') }}
		</label>
		<template v-if="model.enabled">
			<p class="text-xs text-muted-foreground">{{ store.getTranslation('mcp.oauth.hint') }}</p>
			<details :open="!!(model.clientId || model.scopes)" class="space-y-2">
				<summary class="cursor-pointer text-sm">{{ store.getTranslation('mcp.accounts.advanced') }}</summary>
				<ShadInput v-model="model.clientId" :placeholder="store.getTranslation('mcp.oauth.client_id')" class="h-9" data-testid="mcp-oauth-client-id" />
				<ShadInput v-if="model.clientId.trim()" v-model="model.clientSecret" type="password" :placeholder="store.getTranslation('mcp.oauth.client_secret')" class="h-9" />
				<ShadInput v-model="model.scopes" :placeholder="store.getTranslation('mcp.oauth.scopes')" class="h-9" />
			</details>
		</template>
	</div>
</template>

<script setup lang="ts">
import {useMainStore} from '@/stores';
import type {McpOAuthForm} from '~/utils/mcp';

const model = defineModel<McpOAuthForm>({required: true});
const store = useMainStore();
</script>
