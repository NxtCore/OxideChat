<template>
	<div class="space-y-3 rounded-lg border border-border bg-card p-3.5" :data-testid="bindKey ? `interactive-checklist-${bindKey}` : 'interactive-checklist'">
		<div v-if="str('title') || items.length > 0" class="space-y-2">
			<div class="flex items-center justify-between gap-2">
				<p v-if="str('title')" class="truncate text-sm font-semibold text-foreground">{{ str('title') }}</p>
				<span class="ml-auto shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
					{{ store.getTranslation('chat.interactive_ui.checklist_progress', {done: doneCount, total: items.length}) }}
				</span>
			</div>
			<div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
				<div class="h-full rounded-full bg-primary transition-all duration-200" :style="{width: `${progressPct}%`}" />
			</div>
		</div>

		<div class="space-y-1.5">
			<label
				v-for="item in items"
				:key="item.id"
				class="flex cursor-pointer items-start gap-2.5 rounded-md px-1.5 py-1 transition-colors hover:bg-muted/50"
				:data-testid="`interactive-checklist-item-${item.id}`"
			>
				<ShadCheckbox class="mt-0.5" :model-value="isChecked(item.id)" @update:model-value="val => setChecked(item.id, val === true)" />
				<span class="min-w-0 flex-1 space-y-0.5 leading-tight">
					<span class="block text-sm font-medium transition-colors" :class="isChecked(item.id) ? 'text-muted-foreground line-through' : 'text-foreground'">
						{{ item.label }}
					</span>
					<span v-if="item.description" class="block text-xs text-muted-foreground">{{ item.description }}</span>
				</span>
			</label>
		</div>
	</div>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import {asString, autoStateKey, type UiElementNode} from '~/utils/interactiveUi';

interface ChecklistItem {
	id: string;
	label: string;
	description?: string;
}

const props = defineProps<{node: UiElementNode; path: string}>();
const store = useMainStore();
const {host, str, array, bindKey} = useInteractiveUiNode(() => props.node);

const stateKey = computed(() => bindKey.value || autoStateKey('checklist', props.path));

const items = computed<ChecklistItem[]>(() =>
	array('items')
		.map((item, idx) => {
			if (typeof item === 'string' || typeof item === 'number') {
				const label = String(item);
				return label ? {id: `item-${idx}`, label} : null;
			}
			if (item && typeof item === 'object' && !Array.isArray(item)) {
				const rec = item as Record<string, unknown>;
				const id = asString(rec.id, `item-${idx}`);
				const label = asString(rec.label) || asString(rec.title) || id;
				const description = asString(rec.description) || undefined;
				return label ? (description ? {id, label, description} : {id, label}) : null;
			}
			return null;
		})
		.filter((item): item is ChecklistItem => item !== null)
);

const rawSaved = computed(() => (Object.hasOwn(host.state.value, stateKey.value) ? host.state.value[stateKey.value] : undefined));

const checkedSet = computed<Set<string>>(() => {
	const saved = rawSaved.value;
	if (Array.isArray(saved)) return new Set(saved.map(v => asString(v)).filter(Boolean));
	if (saved && typeof saved === 'object') {
		return new Set(
			Object.entries(saved as Record<string, unknown>)
				.filter(([, v]) => Boolean(v))
				.map(([k]) => k)
		);
	}
	return new Set();
});

const doneCount = computed(() => items.value.filter(item => checkedSet.value.has(item.id)).length);
const progressPct = computed(() => (items.value.length > 0 ? Math.round((doneCount.value / items.value.length) * 100) : 0));

function isChecked(id: string): boolean {
	return checkedSet.value.has(id);
}

function setChecked(id: string, checked: boolean) {
	const saved = rawSaved.value;
	if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
		const next: Record<string, boolean> = {};
		for (const [k, v] of Object.entries(saved as Record<string, unknown>)) {
			next[k] = Boolean(v);
		}
		next[id] = checked;
		host.updateState({[stateKey.value]: next}, true);
		return;
	}
	const next = new Set(checkedSet.value);
	if (checked) next.add(id);
	else next.delete(id);
	host.updateState({[stateKey.value]: [...next]}, true);
}
</script>
