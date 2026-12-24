<template>
	<div class="w-full">
		<ActivityToggle :open="open" :title="title" :live="live" :elapsed="elapsed" :failed="failed" :steps="steps" class="flex min-h-6 items-center gap-2 rounded-md text-left text-sm text-muted-foreground transition-colors hover:text-foreground focus-ring-visible" @toggle="folded = open" />
		<ol v-if="open && steps.length" class="mt-3 w-full space-y-3 pb-1" data-testid="reasoning-content">
			<li v-for="(step, index) in steps" :key="step.key" :data-testid="stepTestId(step)" :data-status="step.state" class="relative" :class="step.kind === 'agent' ? 'pl-2' : ''">
				<span v-if="index < steps.length - 1 || step.kind !== 'agent'" class="absolute -left-8 -top-3 w-px bg-border/50" :class="index < steps.length - 1 ? 'bottom-0' : 'h-4'" aria-hidden="true" />
				<template v-if="step.kind === 'agent'">
					<svg class="absolute -left-8 -top-3 h-9 w-10 overflow-visible text-border/60" viewBox="0 0 40 36" fill="none" aria-hidden="true">
						<path d="M0 0 V8 Q0 26 18 26 H38" stroke="currentColor" :stroke-dasharray="step.state === 'running' ? '3 4' : undefined" :class="step.state === 'running' ? 'activity-dash text-primary' : ''" />
					</svg>
					<div class="overflow-hidden rounded-xl bg-muted/50">
						<button type="button" :aria-expanded="expanded.has(step.key)" class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted focus-ring-visible" @click="toggle(step.key)">
							<ActivityStepIcon :step="step" size="h-4 w-4" class="shrink-0" />
							<span class="shrink-0 font-medium">{{ step.title }}</span>
							<span class="min-w-0 flex-1 truncate text-muted-foreground">{{ expanded.has(step.key) ? '' : step.detail }}</span>
							<span class="shrink-0 text-[13px] tabular-nums" :class="step.state === 'failed' ? 'text-destructive' : step.state === 'running' ? 'activity-shimmer' : 'text-muted-foreground'">{{ step.status }}</span>
						</button>
						<div v-if="expanded.has(step.key)" class="activity-reveal px-3 pb-3 pl-[38px]"><ActivityDetail :step="step" @content-click="emit('content-click', $event)" /></div>
					</div>
				</template>

				<template v-else>
					<span class="absolute -left-[42px] top-0.5 grid h-5 w-5 place-items-center rounded-full bg-background" :class="step.state === 'failed' ? 'text-destructive' : step.state === 'running' ? 'text-primary' : 'text-muted-foreground'">
						<ActivityStepIcon v-if="step.kind === 'tool'" :step="step" />
						<span v-else class="h-1.5 w-1.5 rounded-full bg-current" :class="step.state === 'running' ? 'animate-pulse' : ''" />
					</span>
					<ActivityDetail v-if="step.kind === 'note'" :step="step" @content-click="emit('content-click', $event)" />
					<template v-else>
						<button type="button" :aria-expanded="isOpen(step)" class="flex min-h-6 w-full items-baseline gap-2 rounded-md text-left text-sm focus-ring-visible" @click="toggle(step.key)">
							<template v-if="step.kind === 'thought'">
								<span class="min-w-0 flex-1 text-muted-foreground transition-colors hover:text-foreground" :class="[step.state === 'running' ? 'activity-shimmer' : '', isOpen(step) ? '' : 'line-clamp-2']">{{ isOpen(step) ? step.title : step.detail }}</span>
							</template>
							<template v-else>
								<span class="shrink-0" :class="step.state === 'running' ? 'activity-shimmer' : 'text-foreground'">{{ step.title }}</span>
								<span class="min-w-0 flex-1 truncate text-muted-foreground transition-colors hover:text-foreground">{{ expanded.has(step.key) ? '' : step.detail }}</span>
							</template>
							<span v-if="step.status" class="shrink-0 text-[13px] tabular-nums" :class="step.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'">{{ step.status }}</span>
						</button>
						<div v-if="isOpen(step)" class="activity-reveal pb-2 pt-1.5"><ActivityDetail :step="step" @content-click="emit('content-click', $event)" /></div>
					</template>
				</template>
			</li>
		</ol>
	</div>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import {isSoleThought, stepTestId, type ActivityProps, type ActivityStep} from '~/utils/chatActivity';
import ActivityDetail from './ActivityDetail.vue';
import ActivityStepIcon from './ActivityStepIcon.vue';
import ActivityToggle from './ActivityToggle.vue';

const props = defineProps<ActivityProps>();
const emit = defineEmits<{'content-click': [event: MouseEvent]}>();
const store = useMainStore();
const {expanded, toggle} = useExpandedSteps();

const folded = ref<boolean | null>(null);
const open = computed(() => !(folded.value ?? (!props.live && isSoleThought(props.steps))));

function isOpen(step: ActivityStep): boolean {
	return expanded.value.has(step.key) !== (step.kind === 'thought' && (step.state === 'running' || isSoleThought(props.steps)));
}
</script>
