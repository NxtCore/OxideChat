<template>
	<SettingsPage :title="store.getTranslation('settings.profile.title')" :description="store.getTranslation('settings.profile.description')">
		<div class="rounded-lg border border-border bg-card p-6">
			<div class="flex items-start gap-6 mb-6">
				<div class="h-20 w-20 rounded-lg bg-primary flex items-center justify-center">
					<span class="text-2xl font-semibold text-primary-foreground">{{ userInitials }}</span>
				</div>
			</div>

			<div class="flex items-center justify-between py-4 border-t border-border">
				<div>
					<span class="text-sm text-muted-foreground">{{ store.getTranslation('settings.profile.name') }}</span>
					<p class="text-foreground font-medium">{{ store.auth.user?.username }}</p>
				</div>
				<button
					type="button"
					:aria-label="`${store.getTranslation('common.copy')} ${store.getTranslation('settings.profile.name')}`"
					@click="store.copyToClipboard(store.auth.user?.username as string)"
					class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors"
				>
					<Copy class="h-4 w-4" aria-hidden="true" />
				</button>
			</div>

			<div class="flex items-center justify-between py-4 border-t border-border">
				<div>
					<span class="text-sm text-muted-foreground">{{ store.getTranslation('settings.profile.email') }}</span>
					<p class="text-foreground font-medium">{{ store.auth.user?.email }}</p>
				</div>
				<button
					type="button"
					:aria-label="`${store.getTranslation('common.copy')} ${store.getTranslation('settings.profile.email')}`"
					@click="store.copyToClipboard(store.auth.user?.email as string)"
					class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors"
				>
					<Copy class="h-4 w-4" aria-hidden="true" />
				</button>
			</div>

			<div class="flex items-center justify-between py-4 border-t border-border">
				<div>
					<span class="text-sm text-muted-foreground">{{ store.getTranslation('settings.profile.user_id') }}</span>
					<p class="text-foreground font-mono text-sm">{{ store.auth.user?.id }}</p>
				</div>
				<button
					type="button"
					:aria-label="`${store.getTranslation('common.copy')} ${store.getTranslation('settings.profile.user_id')}`"
					@click="store.copyToClipboard(store.auth.user?.id as string)"
					class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors"
				>
					<Copy class="h-4 w-4" aria-hidden="true" />
				</button>
			</div>
		</div>
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.profile', titleFallback: 'Profile'});

import {Copy} from 'lucide-vue-next';
import {useMainStore} from '@/stores';

const store = useMainStore();

const userInitials = computed(() => {
	const username = store.auth.user?.username || 'U';
	return username.slice(0, 2).toUpperCase();
});
</script>
