<template>
	<div class="space-y-3" data-testid="interactive-timeline">
		<div v-if="str('title')" class="flex items-center gap-3">
			<span class="shrink-0 font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{{ str('title') }}</span>
			<div class="h-px flex-1 bg-border" />
		</div>

		<ol class="relative">
			<li v-for="(step, idx) in steps" :key="`${path}-step-${idx}`" class="flex gap-3" data-testid="interactive-timeline-step">
				<div class="flex flex-col items-center">
					<span
						v-if="bool('numbered')"
						class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums"
						:class="NUMBER_CLASSES[step.tone]"
					>
						{{ idx + 1 }}
					</span>
					<span v-else class="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ring-4 ring-background" :class="DOT_CLASSES[step.tone]" />
					<div v-if="idx < steps.length - 1" class="mt-1.5 w-px flex-1 bg-border" />
				</div>

				<div class="min-w-0 flex-1" :class="idx < steps.length - 1 ? 'pb-5' : ''">
					<div v-if="step.title || step.badge" class="flex flex-wrap items-center gap-2">
						<p v-if="step.title" class="text-sm font-semibold text-foreground">{{ step.title }}</p>
						<span v-if="step.badge" class="rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
							{{ step.badge }}
						</span>
					</div>
					<p v-if="step.description" class="mt-0.5 text-xs leading-relaxed text-muted-foreground">{{ step.description }}</p>
					<div v-if="step.node.children.length > 0" class="mt-2.5 space-y-2.5">
						<InteractiveUiChildren :nodes="step.node.children" :path="`${path}-step-${idx}`" />
					</div>
				</div>
			</li>
		</ol>
	</div>
</template>

<script setup lang="ts">
import {asEnum, asString, resolveProps, type UiElementNode} from '~/utils/interactiveUi';
import InteractiveUiChildren from '../InteractiveUiChildren.vue';

const TONES = ['default', 'info', 'success', 'warning', 'danger'] as const;

const DOT_CLASSES = {
	default: 'bg-muted-foreground',
	info: 'bg-primary',
	success: 'bg-success',
	warning: 'bg-warning',
	danger: 'bg-destructive',
} as const;

const NUMBER_CLASSES = {
	default: 'border-border bg-muted text-muted-foreground',
	info: 'border-primary/40 bg-primary/10 text-primary',
	success: 'border-success/40 bg-success/10 text-success',
	warning: 'border-warning/40 bg-warning/10 text-warning',
	danger: 'border-destructive/40 bg-destructive/10 text-destructive',
} as const;

const props = defineProps<{node: UiElementNode; path: string}>();
const {host, str, bool} = useInteractiveUiNode(() => props.node);

const steps = computed(() =>
	props.node.children
		.filter((c): c is UiElementNode => c.kind === 'element' && c.tag === 'Step')
		.map(step => {
			const sp = resolveProps(step.props, host.state.value);
			return {
				title: asString(sp.title),
				description: asString(sp.description),
				badge: asString(sp.badge),
				tone: asEnum(sp.tone, TONES, 'default'),
				node: step,
			};
		})
);
</script>
