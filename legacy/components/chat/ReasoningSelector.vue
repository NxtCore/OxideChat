<template>
	<ShadPopover>
		<ShadPopoverTrigger as-child>
			<ShadButton
				variant="ghost"
				size="sm"
				class="min-w-0 shrink gap-1.5 rounded-full bg-muted/60 text-xs hover:bg-muted"
				data-testid="reasoning-selector"
				:aria-label="`${title}: ${displayLabel}`"
			>
				<Brain aria-hidden="true" />
				<span class="truncate">{{ displayLabel }}</span>
				<ChevronDown class="size-3 text-muted-foreground" aria-hidden="true" />
			</ShadButton>
		</ShadPopoverTrigger>
		<ShadPopoverContent align="end" :collision-padding="8" class="max-h-[var(--reka-popover-content-available-height)] w-72 max-w-[calc(100vw-1rem)] space-y-4 overflow-y-auto rounded-2xl p-4" data-testid="reasoning-panel">
			<div v-if="efforts.length" class="space-y-3">
				<div class="flex items-center justify-between gap-2 text-sm font-medium">
					<span>{{ title }}</span>
					<span class="text-primary">{{ effortLabel }}</span>
				</div>
				<template v-if="efforts.length > 1">
					<ShadSlider
						:aria-label="`${title}: ${effortLabel}`"
						:model-value="[effortIndex]"
						:max="efforts.length - 1"
						:step="1"
						@update:model-value="setEffort"
					/>
					<div class="flex justify-between text-xs text-muted-foreground">
						<span>{{ efforts[0]?.label }}</span>
						<span>{{ efforts.at(-1)?.label }}</span>
					</div>
				</template>
			</div>
			<div v-if="budget" class="space-y-3">
				<div class="flex items-center justify-between gap-2">
					<ShadLabel for="reasoning-budget">{{ tokenLabel }}</ShadLabel>
					<ShadButton variant="ghost" size="sm" class="text-xs text-muted-foreground" :disabled="modelStore.reasoningBudget === null" @click="modelStore.setReasoningEffort(null, true)">
						{{ store.getTranslation('chat.sampling.reset') }}
					</ShadButton>
				</div>
				<ShadSlider
					v-if="budget.max > budget.min"
					:aria-label="tokenLabel"
					:model-value="[modelStore.reasoningBudget ?? budget.min]"
					:min="budget.min"
					:max="budget.max"
					:step="Math.min(1024, budget.max - budget.min)"
					@update:model-value="values => setBudget(values?.[0])"
				/>
				<ShadInput
					id="reasoning-budget"
					type="number"
					:min="budget.min"
					:max="budget.max"
					:model-value="modelStore.reasoningBudget ?? ''"
					:placeholder="disabledLabel"
					class="h-8"
					@change="changeBudget"
				/>
				<p class="text-xs text-muted-foreground">{{ budget.min.toLocaleString() }} – {{ budget.max.toLocaleString() }} {{ t('tokens') }}</p>
			</div>
		</ShadPopoverContent>
	</ShadPopover>
</template>

<script setup lang="ts">
import {Brain, ChevronDown} from 'lucide-vue-next';
import {useModelStore} from '~/stores/modelStore';
import {useMainStore} from '~/stores';

const store = useMainStore();
const modelStore = useModelStore();
const t = (key: string) => store.getTranslation(`chat.reasoning_selector.${key}`);
const title = computed(() => store.getTranslation('chat.composer.reasoning'));
const tokenLabel = computed(() => t('token_limit'));
const disabledLabel = computed(() => t('disabled'));

const efforts = computed(() => ['none', 'minimal', 'low', 'medium', 'high', 'xhigh']
	.filter(value => modelStore.availableReasoningEfforts.includes(value.toUpperCase()))
	.map(value => ({value, label: t(value === 'xhigh' ? 'extra_high' : value)})));
const effortIndex = computed(() => Math.max(0, efforts.value.findIndex(option => option.value === (modelStore.reasoningEffort ?? 'none'))));
const effortLabel = computed(() => efforts.value[effortIndex.value]?.label);
const budget = computed(() => {
	for (const capability of modelStore.selectedModel?.capabilities ?? []) {
		const match = capability.match(/^REASONING_BUDGET_TOKENS_(\d+)_(\d+)$/);
		if (match) return {min: Number(match[1]), max: Number(match[2])};
	}
	return null;
});

const displayLabel = computed(() => {
	const tokens = budget.value && modelStore.reasoningBudget;
	const label = tokens && tokens % 1024 === 0 ? `${tokens / 1024}K` : tokens?.toLocaleString();
	return [modelStore.reasoningEffort === 'none' || !modelStore.reasoningEffort ? '' : effortLabel.value, label].filter(Boolean).join(' / ') || disabledLabel.value;
});

function setEffort(values?: number[]) {
	const option = efforts.value[values?.[0] ?? -1];
	if (option) modelStore.setReasoningEffort(option.value);
}

function setBudget(value?: number) {
	if (!budget.value || value === undefined || !Number.isFinite(value)) return;
	const tokens = Math.min(budget.value.max, Math.max(budget.value.min, Math.round(value)));
	modelStore.setReasoningEffort(String(tokens), true);
}

function changeBudget(event: Event) {
	const input = event.target as HTMLInputElement;
	if (!input.value) modelStore.setReasoningEffort(null, true);
	else setBudget(input.valueAsNumber);
	input.value = String(modelStore.reasoningBudget ?? '');
}
</script>
