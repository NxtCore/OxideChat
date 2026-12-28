<template>
	<div class="space-y-1.5" data-testid="interactive-progress">
		<div class="flex items-center justify-between gap-2 text-xs">
			<span class="truncate font-medium text-foreground">{{ str('label') }}</span>
			<span class="shrink-0 tabular-nums text-muted-foreground">{{ str('detail') || `${pct}%` }}</span>
		</div>
		<div
			class="h-2.5 w-full overflow-hidden rounded-full bg-muted"
			role="progressbar"
			:aria-valuenow="pct"
			aria-valuemin="0"
			:aria-valuemax="100"
			:aria-label="str('label') || undefined"
		>
			<div class="h-full rounded-full transition-all duration-200" :class="barClass" :style="{width: `${pct}%`}" />
		</div>
	</div>
</template>

<script setup lang="ts">
import {asEnum, type UiElementNode} from '~/utils/interactiveUi';

const props = defineProps<{node: UiElementNode; path: string}>();
const {resolved, str, num} = useInteractiveUiNode(() => props.node);

const max = computed(() => Math.max(0.0001, num('max', 100)));
const pct = computed(() => Math.round(Math.min(100, Math.max(0, (num('value', 0) / max.value) * 100))));

const barClass = computed(() => {
	const variant = asEnum(resolved.value.variant, ['default', 'success', 'warning', 'destructive'] as const, 'default');
	if (variant === 'success') return 'bg-success';
	if (variant === 'warning') return 'bg-warning';
	if (variant === 'destructive') return 'bg-destructive';
	return 'bg-primary';
});
</script>
