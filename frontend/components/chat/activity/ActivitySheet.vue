<template>
	<section class="w-full overflow-hidden rounded-xl bg-card ring-1 ring-border/35">
		<button type="button" :aria-expanded="open" class="flex h-11 w-full items-center gap-2.5 rounded-xl px-3.5 text-left text-sm transition-colors hover:bg-muted/40 focus-ring-visible" data-testid="reasoning-toggle" @click="open = !open">
			<Loader2 v-if="live" class="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden="true" />
			<CircleAlert v-else-if="failed" class="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
			<CircleCheck v-else class="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
			<span class="min-w-0 truncate font-medium">{{ title }}</span>
			<span class="min-w-0 flex-1 truncate text-muted-foreground">
				{{ steps.length === 1 ? text('step') : text('steps', {count: steps.length}) }}<template v-if="failed">, <span class="text-destructive">{{ text('failed', {count: failed}) }}</span></template>
			</span>
			<span v-if="live && elapsed" class="tabular-nums text-muted-foreground">{{ elapsed }}</span>
			<ChevronDown class="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200" :class="open ? 'rotate-180' : ''" aria-hidden="true" />
		</button>

		<ul v-if="open && steps.length" class="border-t border-border/25 py-1" data-testid="reasoning-content">
			<li v-for="step in steps" :key="step.key" :class="expanded.has(step.key) ? 'bg-muted/40' : ''">
				<button
					type="button"
					:aria-expanded="expanded.has(step.key)"
					class="grid h-8 w-full grid-cols-[1rem_minmax(0,1fr)_3rem] items-center gap-x-2.5 px-3.5 text-left text-[13px] transition-colors hover:bg-muted/50 focus-ring-visible sm:grid-cols-[1rem_minmax(0,1fr)_7rem_3rem]"
					@click="toggle(step.key)"
				>
					<ActivityStepIcon :step="step" :class="step.state === 'failed' ? 'text-destructive' : step.state === 'running' ? 'text-primary' : 'text-muted-foreground'" />
					<span class="flex min-w-0 gap-2">
						<span class="shrink-0" :class="step.state === 'failed' ? 'text-destructive' : 'text-foreground'">{{ step.title }}</span>
						<span class="truncate text-muted-foreground">{{ expanded.has(step.key) ? '' : step.detail }}</span>
					</span>
					<span class="hidden h-1 overflow-hidden rounded-full sm:block" aria-hidden="true">
						<span v-if="step.ms" class="block h-full min-w-1 rounded-full transition-[width] duration-700" :class="barColor(step)" :style="{width: `${(step.ms / longest) * 100}%`}" />
					</span>
					<span class="text-right tabular-nums text-muted-foreground">{{ step.ms ? formatDuration(step.ms) : '' }}</span>
				</button>
				<div v-if="expanded.has(step.key)" class="activity-reveal px-3.5 pb-3.5 pl-10 pt-1"><ActivityDetail :step="step" @code-click="emit('code-click', $event)" /></div>
			</li>
		</ul>
	</section>
</template>

<script setup lang="ts">
import {ChevronDown, CircleAlert, CircleCheck, Loader2} from 'lucide-vue-next';
import {formatDuration, type ActivityProps, type ActivityStep} from '~/utils/chatActivity';
import ActivityDetail from './ActivityDetail.vue';
import ActivityStepIcon from './ActivityStepIcon.vue';

const props = defineProps<ActivityProps>();
const emit = defineEmits<{'code-click': [event: MouseEvent]}>();
const text = useActivityText();
const {expanded, toggle} = useExpandedSteps();
const open = ref(props.live || props.steps.length > 1);
const longest = computed(() => Math.max(1, ...props.steps.map(step => step.ms ?? 0)));

function barColor(step: ActivityStep): string {
	if (step.state === 'failed') return 'bg-destructive';
	if (step.state === 'running') return 'animate-pulse bg-primary';
	return step.kind === 'agent' ? 'bg-primary/60' : 'bg-muted-foreground/40';
}
</script>
