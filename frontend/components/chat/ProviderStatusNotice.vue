<template>
	<div
		v-if="notice"
		data-testid="provider-status-notice"
		:data-level="notice.status.level"
		class="mb-2 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"
		:class="notice.status.level === 'maintenance' || notice.status.level === 'degraded' ? 'border-border bg-muted/50 text-muted-foreground' : 'border-destructive/30 bg-destructive/10 text-destructive'"
		role="status"
	>
		<TriangleAlert class="h-3.5 w-3.5 shrink-0" />
		<span class="min-w-0 flex-1 truncate">
			{{ store.getTranslation(`chat.provider_status.${notice.status.level}`, {provider: notice.provider}) }}<template v-if="notice.status.incidents[0]">: {{ notice.status.incidents[0].name }}</template>
		</span>
		<a :href="notice.status.incidents[0]?.url || notice.status.page_url" target="_blank" rel="noopener noreferrer" class="inline-flex shrink-0 items-center gap-1 font-medium underline-offset-2 hover:underline">
			{{ store.getTranslation('chat.provider_status.view') }}
			<ExternalLink class="h-3 w-3" />
		</a>
		<button class="rounded p-0.5 hover:bg-accent" :aria-label="store.getTranslation('chat.provider_status.dismiss')" @click="dismiss">
			<X class="h-3.5 w-3.5" />
		</button>
	</div>
</template>

<script setup lang="ts">
import {ExternalLink, TriangleAlert, X} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useModelStore} from '~/stores/modelStore';
import {statusKey, useProviderStatusStore} from '~/stores/providerStatusStore';

const store = useMainStore();
const modelStore = useModelStore();
const statusStore = useProviderStatusStore();

const notice = computed(() => {
	if (isArena(modelStore.selectedModel?.preset)) return null;
	const provider = modelStore.selectedModel?.provider;
	const status = provider ? statusStore.statuses[provider.id] : undefined;
	if (!provider || !status || status.level === 'operational' || statusStore.dismissed[provider.id] === statusKey(status)) return null;
	return {providerId: provider.id, provider: provider.name, status};
});

function dismiss() {
	if (notice.value) statusStore.dismissed[notice.value.providerId] = statusKey(notice.value.status);
}

watch(() => modelStore.selectedModel?.provider.id, id => id && statusStore.ensure()?.catch(() => undefined), {immediate: true});
</script>
