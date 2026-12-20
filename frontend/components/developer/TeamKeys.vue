<template>
	<div class="w-full space-y-4 pt-4" data-testid="team-keys">
		<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div>
				<h2 class="text-lg font-semibold text-foreground">{{ store.getTranslation('developer.service.title') }}</h2>
				<p class="text-sm text-muted-foreground">{{ store.getTranslation('developer.service.description') }}</p>
			</div>
			<ShadButton size="sm" @click="createOpen = true">
				<Plus class="h-4 w-4" />
				{{ store.getTranslation('developer.service.create') }}
			</ShadButton>
		</div>

		<div v-if="!keys.length" class="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border bg-card py-12 text-center">
			<KeyRound class="h-8 w-8 text-muted-foreground opacity-60" />
			<p class="max-w-sm text-sm text-muted-foreground">{{ store.getTranslation('developer.service.empty') }}</p>
		</div>

		<ul v-else class="space-y-3">
			<DeveloperKeyCard
				v-for="apiKey in keys"
				:key="apiKey.id"
				:api-key="apiKey"
				:test-id="`team-key-${apiKey.name}`"
			>
				<template #badges>
					<ShadBadge v-if="apiKey.service_account" variant="outline">{{ store.getTranslation('developer.service.badge') }}</ShadBadge>
				</template>
				<template #meta>
					{{ apiKey.team_name }}
					·
					{{ apiKey.service_account ? store.getTranslation('developer.service.owner_team') : store.getTranslation('developer.service.owner_user', {user: apiKey.owner_username ?? ''}) }}
					· {{ apiKey.scopes.join(', ') }}
				</template>
				<template #hints>
					<p v-if="apiKey.admin_disabled" class="text-xs text-destructive">{{ store.getTranslation('developer.keys.admin_disabled_hint') }}</p>
				</template>
				<template #actions>
					<template v-if="apiKey.service_account">
						<ShadButton variant="outline" size="sm" @click="limitsTarget = apiKey">
							<Gauge class="h-3.5 w-3.5" />{{ store.getTranslation('developer.keys.limits') }}
						</ShadButton>
						<ShadButton variant="outline" size="sm" @click="budgetTarget = apiKey">
							<Wallet class="h-3.5 w-3.5" />{{ store.getTranslation('developer.keys.budget') }}
						</ShadButton>
						<ShadButton v-if="!apiKey.admin_disabled" variant="outline" size="sm" @click="rotateTarget = apiKey">
							<RefreshCw class="h-3.5 w-3.5" />{{ store.getTranslation('developer.keys.rotate') }}
						</ShadButton>
					</template>
					<ShadButton variant="outline" size="sm" class="text-destructive hover:text-destructive" @click="revokeTarget = apiKey">
						<Ban class="h-3.5 w-3.5" />{{ store.getTranslation('developer.keys.revoke') }}
					</ShadButton>
				</template>
			</DeveloperKeyCard>
		</ul>

		<DeveloperKeyDialogs :dialogs="dialogs" service-account />
	</div>
</template>

<script setup lang="ts">
import {Ban, Gauge, KeyRound, Plus, RefreshCw, Wallet} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import {useDeveloperStore} from '@/stores/developerStore';
import type {DeveloperTeamKey} from '~/types/developer';

const store = useMainStore();
const developer = useDeveloperStore();

const dialogs = useDeveloperKeyDialogs();
const {createOpen, rotateTarget, limitsTarget, budgetTarget, revokeTarget} = dialogs;

const keys = computed<DeveloperTeamKey[]>(() => developer.teamKeys.filter(key => key.service_account || key.user_id !== store.auth.user?.id));
</script>
