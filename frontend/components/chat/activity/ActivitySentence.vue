<template>
	<div class="w-full" data-testid="reasoning-content">
		<p class="text-[15px] leading-7 text-muted-foreground">
			<template v-for="(clause, index) in clauses" :key="clause.key">
				<template v-if="index > 0">{{ index === clauses.length - 1 && !live ? `, ${text('and')} ` : ', ' }}</template>
				<span>{{ index === 0 ? capitalize(clause.before) : clause.before }}</span>
				<template v-for="(item, position) in clause.items" :key="item.key">
					<template v-if="position > 0">{{ position === clause.items.length - 1 ? ` ${text('and')} ` : ', ' }}</template>
					<button
						type="button"
						:aria-expanded="opened === item.key"
						class="rounded-sm underline decoration-dotted underline-offset-[5px] transition-colors focus-ring-visible"
						:class="[
							item.running ? 'activity-shimmer decoration-primary' : item.failed === item.steps.length ? 'text-destructive decoration-destructive/60' : 'text-foreground decoration-muted-foreground/60 hover:decoration-foreground',
							opened === item.key ? 'decoration-solid decoration-primary!' : '',
						]"
						data-testid="reasoning-toggle"
						@click="opened = opened === item.key ? null : item.key"
					><ActivityStepIcon v-if="item.steps[0]?.agent?.model" :step="item.steps[0]" class="mr-1 inline-flex! align-[-2px] text-foreground" />{{ index === 0 && !clause.before ? capitalize(item.label) : item.label }}</button><template v-if="item.aside">{{ ' ' }}<span class="whitespace-nowrap">({{ item.aside }})</span></template>
				</template>
				<span>{{ clause.after }}</span>
			</template>
			<template v-if="live && !clauses.some(clause => clause.items.some(item => item.running))"><template v-if="clauses.length">, </template><span class="activity-shimmer">{{ clauses.length ? title.toLowerCase() : title }}</span></template><template v-else-if="!live">.</template>
		</p>

		<div v-if="openItem" class="activity-reveal mb-2 mt-2 space-y-5 rounded-xl bg-muted/50 px-4 py-3.5">
			<div v-for="step in openItem.steps" :key="step.key">
				<div v-if="step.kind === 'tool' || step.kind === 'agent'" class="mb-1.5 flex items-baseline gap-2 text-sm">
					<span class="font-medium">{{ step.title }}</span>
					<span v-if="step.state === 'failed'" class="text-destructive">{{ store.getTranslation('chat.tool_execution.failed') }}</span>
					<span v-if="step.ms" class="tabular-nums text-muted-foreground">{{ formatDuration(step.ms) }}</span>
				</div>
				<ActivityDetail :step="step" @code-click="emit('code-click', $event)" />
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import {formatDuration, type ActivityProps, type ActivityStep} from '~/utils/chatActivity';
import ActivityDetail from './ActivityDetail.vue';
import ActivityStepIcon from './ActivityStepIcon.vue';

interface Item {
	key: string;
	label: string;
	aside: string;
	running: boolean;
	failed: number;
	steps: ActivityStep[];
}

const props = defineProps<ActivityProps>();
const emit = defineEmits<{'code-click': [event: MouseEvent]}>();
const store = useMainStore();
const text = useActivityText();
const opened = ref<string | null>(null);

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const lower = (value: string) => value.charAt(0).toLowerCase() + value.slice(1);

function item(steps: ActivityStep[]): Item {
	const first = steps[0]!;
	const failed = steps.filter(step => step.state === 'failed').length;
	const thinks = first.kind === 'thought' || first.kind === 'note';
	const ms = steps.reduce((sum, step) => sum + (step.ms ?? 0), 0);
	const running = steps.some(step => step.state === 'running');
	const label = !thinks ? first.title : lower(running ? text('thinking') : ms ? text('thought_for', {time: formatDuration(ms)}) : text('thought'));
	const asides = [steps.length > 1 && !thinks ? text('times', {count: steps.length}) : '', failed ? (steps.length > 1 ? text('failed', {count: failed}) : lower(store.getTranslation('chat.tool_execution.failed'))) : ''];
	return {key: first.key, label, aside: asides.filter(Boolean).join(', '), running, failed, steps};
}

const CLAUSES: Record<string, ActivityStep['kind'][]> = {tool: ['tool'], agent: ['agent'], thought: ['thought', 'note']};

/** One clause for tools, one for agents and one for all thinking; calls of one tool share an item. */
const clauses = computed(() => {
	const runs = Object.entries(CLAUSES).map(([kind, kinds]) => ({kind, steps: props.steps.filter(step => kinds.includes(step.kind))}));
	return runs.filter(run => run.steps.length).map(({kind, steps}) => {
		const groups = new Map<string, ActivityStep[]>();
		for (const step of steps) {
			const name = kind === 'tool' ? step.title : kind === 'agent' ? step.key : kind;
			groups.set(name, [...(groups.get(name) ?? []), step]);
		}
		const [before = '', after = ''] = kind === 'thought' ? [] : text(kind === 'tool' ? 'used' : 'asked').split('{items}');
		return {key: steps[0]!.key, before, after, items: [...groups.values()].map(item)};
	});
});

const openItem = computed(() => clauses.value.flatMap(clause => clause.items).find(entry => entry.key === opened.value));
</script>
