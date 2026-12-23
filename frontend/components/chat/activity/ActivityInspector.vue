<template>
	<div>
		<button
			ref="toggleButton"
			type="button"
			:aria-expanded="isInspected"
			aria-controls="chat-inspector"
			class="flex h-9 max-w-full items-center gap-2.5 rounded-full pl-1.5 pr-3 text-sm transition-colors focus-ring-visible"
			:class="isInspected ? 'bg-accent text-accent-foreground' : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'"
			data-testid="reasoning-toggle"
			@click="isInspected ? close() : open()"
		>
			<span v-if="stack.length" class="flex shrink-0 -space-x-1.5">
				<span v-for="step in stack" :key="step.key" class="grid h-6 w-6 place-items-center rounded-full bg-background text-foreground ring-2" :class="isInspected ? 'ring-accent' : 'ring-muted'"><ActivityStepIcon :step="step" size="h-3 w-3" /></span>
			</span>
			<span v-else class="ml-2 h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
			<span class="truncate" :class="live ? 'activity-shimmer' : 'text-foreground'">{{ title }}</span>
			<span v-if="live && elapsed" class="shrink-0 tabular-nums">{{ elapsed }}</span>
			<span v-else-if="failed" class="shrink-0 text-destructive">{{ store.getTranslation('chat.activity.failed', {count: String(failed)}) }}</span>
			<PanelRight class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
		</button>

		<Teleport v-if="isInspected" defer to="#chat-inspector">
			<header class="flex h-14 shrink-0 items-center gap-2 border-b border-border/30 pl-5 pr-3">
				<h2 ref="heading" tabindex="-1" class="font-medium outline-none">{{ store.getTranslation('chat.activity.title') }}</h2>
				<span class="flex-1 truncate text-sm text-muted-foreground" :class="live ? 'activity-shimmer' : ''">{{ title }}</span>
				<ShadButton variant="ghost" size="icon" class="h-8 w-8" :aria-label="store.getTranslation('chat.activity.close')" @click="close"><X class="h-4 w-4" aria-hidden="true" /></ShadButton>
			</header>
			<div class="flex-1 overflow-y-auto px-5 py-5" data-testid="reasoning-content">
				<ol class="space-y-5">
					<li v-for="step in steps" :key="step.key" :data-testid="stepTestId(step)" :data-status="step.state" class="text-sm">
						<ActivityDetail v-if="step.kind === 'thought' || step.kind === 'note'" :step="step" @code-click="emit('code-click', $event)" />
						<div v-else class="rounded-xl bg-muted/50">
							<button type="button" :aria-expanded="expanded.has(step.key)" class="flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-muted focus-ring-visible" @click="toggle(step.key)">
								<ActivityStepIcon :step="step" size="h-4 w-4" class="mt-0.5 shrink-0" :class="step.state === 'failed' ? 'text-destructive' : ''" />
								<span class="min-w-0 flex-1">
									<span class="flex items-baseline gap-2">
										<span class="flex-1 font-medium" :class="step.state === 'running' ? 'activity-shimmer' : ''">{{ step.title }}</span>
										<span v-if="step.status" class="shrink-0 text-[13px] tabular-nums" :class="step.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'">{{ step.status }}</span>
									</span>
									<span v-if="!expanded.has(step.key)" class="line-clamp-2 text-[13px] text-muted-foreground">{{ step.detail }}</span>
								</span>
							</button>
							<div v-if="expanded.has(step.key)" class="activity-reveal px-3 pb-3 pl-[38px]"><ActivityDetail :step="step" @code-click="emit('code-click', $event)" /></div>
						</div>
					</li>
				</ol>
			</div>
		</Teleport>
	</div>
</template>

<script setup lang="ts">
import {onKeyStroke} from '@vueuse/core';
import {PanelRight, X} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {stepTestId, type ActivityProps, type ActivityStep} from '~/utils/chatActivity';
import ActivityDetail from './ActivityDetail.vue';
import ActivityStepIcon from './ActivityStepIcon.vue';

const props = defineProps<ActivityProps>();
const emit = defineEmits<{'code-click': [event: MouseEvent]}>();
const store = useMainStore();
const inspected = useInspectedActivity();
const {expanded, toggle} = useExpandedSteps();
const isInspected = computed(() => inspected.value === props.id);

const toggleButton = ref<HTMLElement>();
const heading = ref<HTMLElement>();

async function open() {
	inspected.value = props.id;
	await nextTick();
	heading.value?.focus();
}

function close() {
	inspected.value = null;
	toggleButton.value?.focus();
}

onKeyStroke('Escape', () => {
	if (isInspected.value && document.getElementById('chat-inspector')?.contains(document.activeElement)) close();
});

/** One icon per kind of step, at most four. */
const stack = computed(() => {
	const seen = new Map<unknown, ActivityStep>();
	for (const step of props.steps) {
		const identity = step.agent?.model?.id ?? step.icon;
		if (step.kind !== 'note' && !seen.has(identity)) seen.set(identity, step);
	}
	return [...seen.values()].slice(0, 4);
});
</script>
