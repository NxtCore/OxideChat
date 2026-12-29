<template>
	<ShadPopover v-if="limit || modelStore.contextTokens">
		<ShadPopoverTrigger as-child>
			<ShadButton
				type="button"
				variant="ghost"
				size="sm"
				class="h-8 gap-1.5 rounded-full px-2 text-xs tabular-nums text-muted-foreground has-[>svg]:px-2"
				data-testid="context-indicator"
				:aria-label="label"
				:title="label"
			>
				<svg v-if="limit" class="size-4 -rotate-90" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
					<circle cx="10" cy="10" r="8" class="text-muted-foreground/30" />
					<circle v-if="percent" cx="10" cy="10" r="8" pathLength="100" :stroke-dasharray="`${percent} 100`" stroke-linecap="round" class="motion-safe:transition-[stroke-dasharray]" :class="color" />
				</svg>
				<Gauge v-else aria-hidden="true" />
				<span v-if="limit" data-testid="context-indicator-percent" :class="nearLimit ? color : ''">{{ displayed }}%</span>
			</ShadButton>
		</ShadPopoverTrigger>
		<ShadPopoverContent side="top" :collision-padding="8" :aria-label="title" class="w-64 max-w-[calc(100vw-1rem)] space-y-2.5 rounded-xl p-3 text-xs" data-testid="context-details">
			<div class="flex items-center justify-between gap-2">
				<span class="font-semibold">{{ title }}</span>
				<span v-if="limit" class="font-medium tabular-nums" :class="color">{{ displayed }}%</span>
			</div>
			<div v-if="limit" class="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
				<div class="h-full rounded-full bg-current" :class="color" :style="{width: `${percent}%`}" />
			</div>
			<p class="tabular-nums text-muted-foreground">{{ tokens }}</p>
			<p v-if="nearLimit" class="flex items-center gap-1.5 font-medium text-warning">
				<TriangleAlert class="size-3.5 shrink-0" aria-hidden="true" />
				{{ store.getTranslation('chat.context_indicator.approaching_limit') }}
			</p>
		</ShadPopoverContent>
	</ShadPopover>
</template>

<script setup lang="ts">
import {Gauge, TriangleAlert} from 'lucide-vue-next';
import {useModelStore} from '~/stores/modelStore';
import {useMainStore} from '~/stores';

const modelStore = useModelStore();
const store = useMainStore();
const title = computed(() => store.getTranslation('chat.context_indicator.usage'));
const limit = computed(() => modelStore.selectedModel?.context_length);
const percent = computed(() => modelStore.contextPercentage);
const displayed = computed(() => percent.value > 0 && percent.value < 1 ? '<1' : Math.round(percent.value));
const nearLimit = computed(() => percent.value >= 80);
const color = computed(() => percent.value >= 90 ? 'text-destructive' : nearLimit.value ? 'text-warning' : 'text-primary');
const tokens = computed(() => {
	const language = store.base?.language;
	const used = modelStore.contextTokens.toLocaleString(language);
	const counts = limit.value ? `${used} / ${limit.value.toLocaleString(language)}` : used;
	return `${counts} ${store.getTranslation('chat.context_indicator.tokens')}`;
});
const label = computed(() => {
	const usage = limit.value ? store.getTranslation('chat.context_indicator.percent_used', {percent: displayed.value}) : title.value;
	return `${usage} · ${tokens.value}`;
});
</script>
