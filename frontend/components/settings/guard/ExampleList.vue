<template>
	<div class="space-y-2" :data-testid="testId">
		<div class="flex flex-wrap gap-1.5">
			<span
				v-for="(item, index) in modelValue"
				:key="index"
				class="inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-xs"
				:class="tone === 'match' ? 'border-destructive/30 bg-destructive/10 text-destructive' : tone === 'pass' ? 'border-primary/30 bg-primary/5 text-foreground' : 'border-border bg-muted text-foreground'"
				:data-testid="`${testId}-item`"
			>
				<span class="truncate">{{ item }}</span>
				<button type="button" class="shrink-0 rounded-full px-1 opacity-60 hover:opacity-100" :aria-label="store.getTranslation('common.remove')" @click="remove(index)">×</button>
			</span>
			<span v-if="modelValue.length === 0" class="text-xs text-muted-foreground">{{ empty }}</span>
		</div>
		<div class="flex gap-2">
			<ShadInput v-model="draft" class="h-8 text-sm" :placeholder="placeholder" :data-testid="`${testId}-input`" @keydown.enter.prevent="add" />
			<ShadButton type="button" variant="outline" size="sm" :disabled="!draft.trim()" :data-testid="`${testId}-add`" @click="add">{{ store.getTranslation('guard.settings.editor.example_add') }}</ShadButton>
		</div>
	</div>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';

const props = defineProps<{modelValue: string[]; tone?: 'match' | 'pass'; placeholder?: string; empty?: string; testId: string}>();
const emit = defineEmits<{'update:modelValue': [value: string[]]}>();
const store = useMainStore();
const draft = ref('');

function add() {
	const value = draft.value.trim();
	if (!value) return;
	emit('update:modelValue', [...props.modelValue, value]);
	draft.value = '';
}

function remove(index: number) {
	emit('update:modelValue', props.modelValue.filter((_, current) => current !== index));
}
</script>
