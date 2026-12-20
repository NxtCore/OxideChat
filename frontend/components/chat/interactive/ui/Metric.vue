<template>
	<div class="rounded-lg border border-border bg-muted/30 px-3.5 py-2.5" data-testid="interactive-metric">
		<p v-if="str('label')" class="text-xs font-medium text-muted-foreground">{{ str('label') }}</p>
		<p class="mt-0.5 text-xl font-semibold tracking-tight tabular-nums text-foreground" data-testid="interactive-metric-value">
			{{ formatted }}
		</p>
		<p v-if="str('detail')" class="mt-0.5 text-xs text-muted-foreground">{{ str('detail') }}</p>
	</div>
</template>

<script setup lang="ts">
import type {UiElementNode} from '~/utils/interactiveUi';

const props = defineProps<{node: UiElementNode; path: string}>();
const {resolved, str} = useInteractiveUiNode(() => props.node);

const formatted = computed(() => {
	const v = resolved.value.value;
	if (v === null || v === undefined) return '—';
	if (typeof v === 'number') return Number.isFinite(v) ? v.toLocaleString() : '—';
	return String(v);
});
</script>
