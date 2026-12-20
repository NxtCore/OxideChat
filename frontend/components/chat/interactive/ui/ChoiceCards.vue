<template>
	<div class="space-y-1.5" :data-testid="bindKey ? `interactive-choice-cards-${bindKey}` : 'interactive-choice-cards'">
		<ShadLabel v-if="str('label')" class="text-xs font-medium text-foreground">{{ str('label') }}</ShadLabel>
		<div class="grid gap-2" :class="gridClass" :role="multi ? 'group' : 'radiogroup'" :aria-label="str('label') || undefined">
			<button
				v-for="opt in options"
				:key="opt.value"
				type="button"
				:role="multi ? 'checkbox' : 'radio'"
				:aria-checked="isSelected(opt.value)"
				class="flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors"
				:class="isSelected(opt.value) ? 'border-primary bg-primary/5' : 'border-border bg-card hover:bg-muted/50'"
				:data-testid="`interactive-choice-${opt.value}`"
				@click="toggle(opt.value)"
			>
				<span
					class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border transition-colors"
					:class="[
						multi ? 'rounded-sm' : 'rounded-full',
						isSelected(opt.value) ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40 bg-background',
					]"
				>
					<Check v-if="isSelected(opt.value)" class="h-3 w-3" />
				</span>
				<span class="min-w-0 flex-1 space-y-0.5">
					<span class="block text-sm font-medium text-foreground">{{ opt.label }}</span>
					<span v-if="opt.description" class="block text-xs text-muted-foreground">{{ opt.description }}</span>
				</span>
			</button>
		</div>
	</div>
</template>

<script setup lang="ts">
import {Check} from 'lucide-vue-next';
import {asString, normalizeOptions, type UiElementNode} from '~/utils/interactiveUi';

const props = defineProps<{node: UiElementNode; path: string}>();
const {str, num, bool, array, bindKey, bound, setBound} = useInteractiveUiNode(() => props.node);

const options = computed(() => normalizeOptions(array('options')));
const multi = computed(() => bool('multi'));

const gridClass = computed(() => {
	const rawCols = Math.trunc(num('columns', options.value.length >= 2 ? 2 : 1));
	const cols = Math.min(3, Math.max(1, rawCols));
	if (cols === 1) return 'grid-cols-1';
	if (cols === 3) return 'grid-cols-1 sm:grid-cols-3';
	return 'grid-cols-1 sm:grid-cols-2';
});

const selectedList = computed<string[]>(() => {
	const raw = bound.value;
	if (Array.isArray(raw)) return raw.map(v => asString(v)).filter(Boolean);
	const single = asString(raw);
	return single ? [single] : [];
});

function isSelected(value: string): boolean {
	return selectedList.value.includes(value);
}

function toggle(value: string) {
	if (!multi.value) {
		setBound(value, true);
		return;
	}
	const next = isSelected(value) ? selectedList.value.filter(v => v !== value) : [...selectedList.value, value];
	setBound(next, true);
}
</script>
