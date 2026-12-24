<template>
	<div class="w-full">
		<ActivityToggle :open="open" :title="title" :live="live" :elapsed="elapsed" :failed="failed" :steps="steps" class="flex w-full items-center gap-2 rounded-md py-1 text-left text-sm text-muted-foreground transition-colors hover:text-foreground focus-ring-visible" @toggle="open = !open">
			<span class="h-px flex-1 bg-border/40" aria-hidden="true" />
		</ActivityToggle>

		<ul v-if="rows.length" class="mt-1 -ml-1.5" data-testid="reasoning-content">
			<li v-if="live && !open && hidden > 0">
				<button type="button" class="h-7 rounded-md px-1.5 text-[13px] text-muted-foreground/80 hover:text-foreground focus-ring-visible" @click="open = true">{{ store.getTranslation('chat.activity.show_earlier', {count: String(hidden)}) }}</button>
			</li>
			<li v-for="step in rows" :key="step.key" :data-testid="stepTestId(step)" :data-status="step.state">
				<div v-if="step.kind === 'note' || (soleThought && open)" class="px-1.5 py-1.5"><ActivityDetail :step="step" @content-click="emit('content-click', $event)" /></div>
				<template v-else>
					<button
						type="button"
						:aria-expanded="expanded.has(step.key)"
						class="flex h-7 w-full items-center gap-2.5 rounded-md px-1.5 text-left text-[13px] transition-colors hover:bg-muted/60 focus-ring-visible"
						@click="toggle(step.key)"
					>
						<ActivityStepIcon :step="step" class="shrink-0" :class="step.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'" />
						<span class="shrink-0" :class="step.state === 'running' ? 'activity-shimmer' : 'text-foreground/90'">{{ step.title }}</span>
						<span class="min-w-0 flex-1 truncate text-muted-foreground">{{ expanded.has(step.key) ? '' : step.detail }}</span>
						<span v-if="step.status" class="shrink-0 tabular-nums" :class="step.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'">{{ step.status }}</span>
					</button>
					<div v-if="expanded.has(step.key)" class="activity-reveal pb-3 pl-[30px] pr-1.5 pt-1.5"><ActivityDetail :step="step" @content-click="emit('content-click', $event)" /></div>
				</template>
			</li>
		</ul>
	</div>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import {isSoleThought, stepTestId, type ActivityProps} from '~/utils/chatActivity';
import ActivityDetail from './ActivityDetail.vue';
import ActivityStepIcon from './ActivityStepIcon.vue';
import ActivityToggle from './ActivityToggle.vue';

const LIVE_ROWS = 4;

const props = defineProps<ActivityProps>();
const emit = defineEmits<{'content-click': [event: MouseEvent]}>();
const store = useMainStore();
const open = ref(false);
const {expanded, toggle} = useExpandedSteps();

const soleThought = computed(() => isSoleThought(props.steps));
const rows = computed(() => (open.value ? props.steps : props.live ? props.steps.slice(-LIVE_ROWS) : []));
const hidden = computed(() => props.steps.length - rows.value.length);
</script>
