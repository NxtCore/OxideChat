<template>
	<div class="flex gap-3 rounded-lg border px-3.5 py-3" :class="tone.box" data-testid="interactive-callout">
		<component :is="tone.icon" class="mt-0.5 h-4 w-4 shrink-0" :class="tone.iconClass" />
		<div class="min-w-0 flex-1 space-y-1">
			<p v-if="str('title')" class="text-sm font-semibold" :class="tone.titleClass">{{ str('title') }}</p>
			<div class="space-y-2 text-sm text-foreground">
				<InteractiveUiChildren :nodes="node.children" :path="path" />
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
import {AlertCircle, AlertTriangle, Info, Lightbulb} from 'lucide-vue-next';
import {asEnum, type UiElementNode} from '~/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren.vue';

const props = defineProps<{node: UiElementNode; path: string}>();
const {resolved, str} = useInteractiveUiNode(() => props.node);

const TONES = {
	info: {box: 'border-primary/30 bg-primary/5', iconClass: 'text-primary', titleClass: 'text-primary', icon: Info},
	tip: {box: 'border-success/30 bg-success/5', iconClass: 'text-success', titleClass: 'text-success', icon: Lightbulb},
	warning: {box: 'border-warning/30 bg-warning/5', iconClass: 'text-warning', titleClass: 'text-warning', icon: AlertTriangle},
	danger: {box: 'border-destructive/30 bg-destructive/5', iconClass: 'text-destructive', titleClass: 'text-destructive', icon: AlertCircle},
} as const;

const tone = computed(() => {
	const variant = asEnum(resolved.value.variant, ['info', 'tip', 'warning', 'danger'] as const, 'info');
	return TONES[variant];
});
</script>
