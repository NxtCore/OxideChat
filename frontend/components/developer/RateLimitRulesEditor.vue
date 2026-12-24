<template>
	<p v-if="!rules.length" class="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
		{{ store.getTranslation('developer.limits.empty') }}
	</p>
	<div v-for="(rule, index) in rules" :key="index" class="grid grid-cols-2 gap-2 rounded-md border border-border p-3 sm:grid-cols-[1fr_1fr_1fr_1fr_auto]">
		<div class="space-y-1">
			<ShadLabel class="text-xs">{{ store.getTranslation('developer.limits.route_class') }}</ShadLabel>
			<ShadSelect v-model="rule.route_class">
				<ShadSelectTrigger class="w-full"><ShadSelectValue /></ShadSelectTrigger>
				<ShadSelectContent>
					<ShadSelectItem value="inference">{{ store.getTranslation('developer.limits.class_inference') }}</ShadSelectItem>
					<ShadSelectItem value="utility">{{ store.getTranslation('developer.limits.class_utility') }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
		</div>
		<div class="space-y-1">
			<ShadLabel class="text-xs">{{ store.getTranslation('developer.limits.metric') }}</ShadLabel>
			<ShadSelect v-model="rule.metric">
				<ShadSelectTrigger class="w-full"><ShadSelectValue /></ShadSelectTrigger>
				<ShadSelectContent>
					<ShadSelectItem value="requests">{{ store.getTranslation('developer.limits.metric_requests') }}</ShadSelectItem>
					<ShadSelectItem value="tokens">{{ store.getTranslation('developer.limits.metric_tokens') }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
		</div>
		<div class="space-y-1">
			<ShadLabel class="text-xs">{{ store.getTranslation('developer.limits.capacity') }}</ShadLabel>
			<ShadInput v-model.number="rule.capacity" type="number" min="1" />
		</div>
		<div class="space-y-1">
			<ShadLabel class="text-xs">{{ store.getTranslation('developer.limits.period') }}</ShadLabel>
			<ShadInput v-model.number="rule.refill_period_seconds" type="number" min="1" />
		</div>
		<div class="flex items-end">
			<ShadButton variant="ghost" size="icon" :aria-label="store.getTranslation('common.remove')" @click="rules.splice(index, 1)">
				<Trash2 class="h-4 w-4" />
			</ShadButton>
		</div>
	</div>
	<ShadButton variant="outline" size="sm" @click="addRule">
		<Plus class="h-4 w-4" />
		{{ store.getTranslation('developer.limits.add') }}
	</ShadButton>
</template>

<script setup lang="ts">
import {Plus, Trash2} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import type {DeveloperKeyRule} from '~/types/developer';

const rules = defineModel<DeveloperKeyRule[]>({required: true});
const store = useMainStore();

function addRule() {
	rules.value.push({route_class: 'inference', metric: 'requests', capacity: 60, refill_period_seconds: 60});
}
</script>
