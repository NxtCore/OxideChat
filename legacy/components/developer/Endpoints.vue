<template>
	<div class="space-y-4">
		<div v-for="endpoint in GATEWAY_ENDPOINTS" :key="endpoint.id" class="rounded-lg border border-border bg-card p-4" :data-testid="`endpoint-${endpoint.id}`">
			<p class="text-sm font-medium text-foreground">{{ store.getTranslation(endpoint.label) }}</p>
			<div class="mt-2 flex items-center gap-2">
				<code class="min-w-0 flex-1 break-all rounded-md bg-muted px-3 py-1.5 font-mono text-sm text-foreground" :data-testid="`endpoint-url-${endpoint.id}`">{{ origin }}{{ endpoint.path }}</code>
				<ShadButton variant="outline" size="icon" :aria-label="store.getTranslation('developer.reveal.copy')" @click="store.copyToClipboard(`${origin}${endpoint.path}`)">
					<Copy class="h-4 w-4" />
				</ShadButton>
			</div>
			<p v-if="endpoint.hint" class="mt-2 text-xs text-muted-foreground">{{ store.getTranslation(endpoint.hint) }}</p>
			<ul v-if="routes" class="mt-4 grid gap-x-6 gap-y-2 border-t border-border pt-4 sm:grid-cols-2" :data-testid="`gateway-routes-${endpoint.id}`">
				<li v-for="route in endpoint.routes" :key="route.path" class="flex min-w-0 items-center gap-2 text-xs" :data-testid="`gateway-route-${endpoint.id === 'openai' ? '' : `${endpoint.id}-`}${route.path.slice(1).replaceAll('/', '-')}`">
					<ShadBadge variant="outline" class="w-12 shrink-0 justify-center font-mono">{{ route.method }}</ShadBadge>
					<code class="shrink-0 font-mono text-foreground">{{ route.path }}</code>
					<span class="truncate text-muted-foreground">{{ store.getTranslation(route.type ? `developer.model_type.${route.type}` : 'developer.endpoints.models') }}</span>
				</li>
			</ul>
		</div>
	</div>
</template>

<script setup lang="ts">
import {Copy} from 'lucide-vue-next';
import {useMainStore} from '@/stores';

defineProps<{routes?: boolean}>();

const store = useMainStore();
const origin = ref('');

onMounted(() => {
	origin.value = window.location.origin;
});
</script>
