<template>
	<div class="w-full">
		<button type="button" :aria-expanded="open" class="flex min-h-6 items-center gap-2 rounded-md text-left text-sm text-muted-foreground transition-colors hover:text-foreground focus-ring-visible" data-testid="reasoning-toggle" @click="folded = open">
			<span :class="live ? 'activity-shimmer' : ''">{{ title }}</span>
			<span v-if="live && elapsed" class="tabular-nums opacity-70">{{ elapsed }}</span>
			<span v-if="failed" class="text-destructive">{{ text('failed', {count: failed}) }}</span>
			<ChevronRight v-if="steps.length" class="h-3.5 w-3.5 transition-transform duration-200" :class="open ? 'rotate-90' : ''" aria-hidden="true" />
		</button>
		<ol v-if="open && steps.length" class="mt-3 w-full space-y-3 pb-1" data-testid="reasoning-content">
			<li v-for="step in steps" :key="step.key" class="relative" :class="step.kind === 'agent' ? 'pl-2' : ''">
				<template v-if="step.kind === 'agent'">
					<svg class="absolute -left-8 -top-3 h-9 w-10 overflow-visible text-border/60" viewBox="0 0 40 36" fill="none" aria-hidden="true">
						<path d="M0 0 V8 Q0 26 18 26 H38" stroke="currentColor" :stroke-dasharray="step.state === 'running' ? '3 4' : undefined" :class="step.state === 'running' ? 'activity-dash text-primary' : ''" />
					</svg>
					<div class="overflow-hidden rounded-xl bg-muted/50">
						<button type="button" :aria-expanded="expanded.has(step.key)" class="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted focus-ring-visible" @click="toggle(step.key)">
							<ActivityStepIcon :step="step" size="h-4 w-4" class="shrink-0" />
							<span class="shrink-0 font-medium">{{ step.title }}</span>
							<span class="min-w-0 flex-1 truncate text-muted-foreground">{{ expanded.has(step.key) ? '' : step.detail }}</span>
							<span class="shrink-0 text-[13px] tabular-nums" :class="step.state === 'failed' ? 'text-destructive' : step.state === 'running' ? 'activity-shimmer' : 'text-muted-foreground'">{{ stateText(step) }}</span>
						</button>
						<div v-if="expanded.has(step.key)" class="activity-reveal px-3 pb-3 pl-[38px]"><ActivityDetail :step="step" /></div>
					</div>
				</template>

				<template v-else>
					<span class="absolute -left-[42px] top-0.5 grid h-5 w-5 place-items-center rounded-full bg-background" :class="step.state === 'failed' ? 'text-destructive' : step.state === 'running' ? 'text-primary' : 'text-muted-foreground'">
						<ActivityStepIcon v-if="step.kind === 'tool'" :step="step" />
						<span v-else class="h-1.5 w-1.5 rounded-full bg-current" :class="step.state === 'running' ? 'animate-pulse' : ''" />
					</span>
					<ActivityDetail v-if="step.kind === 'note'" :step="step" @code-click="emit('code-click', $event)" />
					<template v-else>
						<button type="button" :aria-expanded="isOpen(step)" class="flex min-h-6 w-full items-baseline gap-2 rounded-md text-left text-sm focus-ring-visible" @click="toggle(step.key)">
							<template v-if="step.kind === 'thought'">
								<span class="min-w-0 flex-1 text-muted-foreground transition-colors hover:text-foreground" :class="[step.state === 'running' ? 'activity-shimmer' : '', isOpen(step) ? '' : 'line-clamp-2']">{{ isOpen(step) ? step.title : step.detail }}</span>
							</template>
							<template v-else>
								<span class="shrink-0" :class="step.state === 'running' ? 'activity-shimmer' : 'text-foreground'">{{ step.title }}</span>
								<span class="min-w-0 flex-1 truncate text-muted-foreground transition-colors hover:text-foreground">{{ expanded.has(step.key) ? '' : step.detail }}</span>
							</template>
							<span v-if="step.state === 'failed' || step.ms" class="shrink-0 text-[13px] tabular-nums" :class="step.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'">{{ stateText(step) }}</span>
						</button>
						<div v-if="isOpen(step)" class="activity-reveal pb-2 pt-1.5"><ActivityDetail :step="step" @code-click="emit('code-click', $event)" /></div>
					</template>
				</template>
			</li>
		</ol>
	</div>
</template>

<script setup lang="ts">
import {ChevronRight} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {formatDuration, type ActivityProps, type ActivityStep} from '~/utils/chatActivity';
import ActivityDetail from './ActivityDetail.vue';
import ActivityStepIcon from './ActivityStepIcon.vue';

const props = defineProps<ActivityProps>();
const emit = defineEmits<{'code-click': [event: MouseEvent]}>();
const store = useMainStore();
const text = useActivityText();
const {expanded, toggle} = useExpandedSteps();

/** The thread stays open unless the reader folds it; a single thought starts folded once it is done. */
const folded = ref<boolean | null>(null);
const open = computed(() => !(folded.value ?? (!props.live && props.steps.length === 1)));

/** A running thought is open until the reader folds it. */
function isOpen(step: ActivityStep): boolean {
	return expanded.value.has(step.key) !== (step.kind === 'thought' && step.state === 'running');
}

function stateText(step: ActivityStep): string {
	if (step.state === 'failed') return store.getTranslation('chat.tool_execution.failed');
	if (step.state === 'stopped') return store.getTranslation('subagents.status.cancelled');
	return step.ms ? formatDuration(step.ms) : '';
}
</script>
