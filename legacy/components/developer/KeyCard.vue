<template>
	<li
		class="rounded-lg border border-border bg-card p-4"
		:class="keyStatus(apiKey) === 'revoked' ? 'opacity-70' : ''"
		:data-testid="testId"
	>
		<div class="flex flex-col gap-3">
			<div class="min-w-0 space-y-1">
				<div class="flex flex-wrap items-center gap-2">
					<span class="truncate font-semibold text-foreground">{{ apiKey.name }}</span>
					<DeveloperKeyStatusBadge :api-key="apiKey" />
					<slot name="badges" />
				</div>
				<p class="font-mono text-sm text-muted-foreground">{{ maskedKey(apiKey) }}</p>
				<p class="text-xs text-muted-foreground">
					<slot name="meta" />
				</p>
				<p class="text-xs text-muted-foreground">
					{{ store.getTranslation('developer.keys.created', {date: formatDateTime(apiKey.created_at)}) }}
					· {{ apiKey.last_used_at ? store.getTranslation('developer.keys.last_used', {date: formatDateTime(apiKey.last_used_at)}) : store.getTranslation('developer.keys.never_used') }}
					<template v-if="apiKey.expires_at"> · {{ store.getTranslation('developer.keys.expires', {date: formatDateTime(apiKey.expires_at)}) }}</template>
					<slot name="timestamps-extra" />
				</p>
				<slot name="hints" />
			</div>

			<div v-if="!apiKey.revoked_at" class="flex flex-wrap items-center gap-2">
				<slot name="actions" />
				<template v-if="editable">
					<ShadButton variant="outline" size="sm" @click="dialogs.limitsTarget = apiKey">
						<Gauge class="h-3.5 w-3.5" />{{ store.getTranslation('developer.keys.limits') }}
					</ShadButton>
					<ShadButton variant="outline" size="sm" @click="dialogs.budgetTarget = apiKey">
						<Wallet class="h-3.5 w-3.5" />{{ store.getTranslation('developer.keys.budget') }}
					</ShadButton>
					<ShadButton v-if="!apiKey.admin_disabled" variant="outline" size="sm" @click="dialogs.rotateTarget = apiKey">
						<RefreshCw class="h-3.5 w-3.5" />{{ store.getTranslation('developer.keys.rotate') }}
					</ShadButton>
				</template>
				<ShadButton variant="outline" size="sm" class="text-destructive hover:text-destructive" @click="dialogs.revokeTarget = apiKey">
					<Ban class="h-3.5 w-3.5" />{{ store.getTranslation('developer.keys.revoke') }}
				</ShadButton>
			</div>
		</div>
	</li>
</template>

<script setup lang="ts">
import {Ban, Gauge, RefreshCw, Wallet} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import type {DeveloperKeyDialogsState} from '~/composables/useDeveloperKeyDialogs';
import type {DeveloperKey} from '~/types/developer';

defineProps<{
	apiKey: DeveloperKey;
	testId: string;
	dialogs: DeveloperKeyDialogsState;
	/** Whether the limits, budget and rotate actions are offered. */
	editable?: boolean;
}>();

const store = useMainStore();
</script>
