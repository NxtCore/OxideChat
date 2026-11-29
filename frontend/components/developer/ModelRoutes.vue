<template>
	<span v-if="groups.length" class="inline-flex items-center gap-1">
		<ShadTooltip v-for="group in groups" :key="group.id">
			<ShadTooltipTrigger as-child>
				<span
					class="inline-flex items-center rounded-full px-1.5 py-0.5"
					:class="group.class"
					tabindex="0"
					:aria-label="[group.title, ...group.lines].join('. ')"
					:data-testid="`model-routes-${group.id}`"
				>
					<component :is="group.icon" class="h-3.5 w-3.5" />
				</span>
			</ShadTooltipTrigger>
			<ShadTooltipContent class="max-w-md">
				<p class="mb-1 text-xs font-medium">{{ group.title }}</p>
				<p v-for="line in group.lines" :key="line" class="whitespace-pre font-mono text-xs">{{ line }}</p>
			</ShadTooltipContent>
		</ShadTooltip>
	</span>
</template>

<script setup lang="ts">
import {ArrowRight, Shuffle} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import {gatewayRoute} from '~/utils/developer';
import type {ChatRouteResponse} from '~/types/generated/ChatRouteResponse';

const props = defineProps<{routes: ChatRouteResponse[]}>();

const store = useMainStore();

function target(route: ChatRouteResponse): string {
	return route.outbound ? store.getTranslation(`developer.protocol.${route.outbound}`) : store.getTranslation('developer.models.route_own_api');
}

const groups = computed(() =>
	[
		{
			id: 'native',
			icon: ArrowRight,
			class: 'bg-primary/10 text-primary',
			title: store.getTranslation('developer.models.routes_native'),
			lines: props.routes.filter(route => route.native).map(route => gatewayRoute(route.inbound)),
		},
		{
			id: 'converted',
			icon: Shuffle,
			class: 'text-muted-foreground',
			title: store.getTranslation('developer.models.routes_converted'),
			lines: props.routes.filter(route => !route.native).map(route => `${gatewayRoute(route.inbound)}  →  ${target(route)}`),
		},
	].filter(group => group.lines.length > 0),
);
</script>
