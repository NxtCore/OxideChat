<template>
	<section role="group" :aria-label="title" class="space-y-2" data-testid="composer-knowledge">
		<div class="flex items-center justify-between gap-2">
			<h3 class="text-sm font-semibold">{{ title }}</h3>
			<span v-if="attachedCount" class="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary" data-testid="composer-chip-knowledge" aria-live="polite">
				{{ store.getTranslation('chat.tool_selector.count', {count: attachedCount}) }}
			</span>
		</div>
		<div class="overflow-hidden rounded-xl border">
			<div v-if="searchable" class="relative border-b">
				<Search class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
				<ShadInput
					v-model="query"
					type="search"
					class="h-9 rounded-none border-none pl-9 text-sm shadow-none focus-visible:ring-inset"
					data-testid="knowledge-filter"
					:aria-label="store.getTranslation('assignments.search')"
					:placeholder="store.getTranslation('assignments.search')"
				/>
			</div>
			<div class="max-h-60 divide-y overflow-y-auto overscroll-contain">
				<label
					v-for="{base, selected, allowed} in visible"
					:key="base.id"
					class="flex items-center gap-3 p-3 transition-colors"
					:class="[
						allowed || selected ? 'cursor-pointer hover:bg-muted/60' : 'cursor-not-allowed',
						selected && allowed && 'bg-primary/5',
					]"
					:data-testid="`composer-knowledge-${base.name}`"
					:data-disabled="!allowed"
				>
					<span class="grid size-8 shrink-0 place-items-center rounded-lg" :class="selected && allowed ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'">
						<LockKeyhole v-if="!allowed" class="size-4" aria-hidden="true" />
						<Database v-else-if="base.mode === 'read_only'" class="size-4" aria-hidden="true" />
						<BookOpen v-else class="size-4" aria-hidden="true" />
					</span>
					<span class="min-w-0 flex-1 space-y-0.5 text-xs text-muted-foreground">
						<span class="block text-sm font-medium wrap-anywhere" :class="{'text-foreground': allowed}">{{ base.name }}</span>
						<span v-if="!allowed" class="block">{{ store.getTranslation('chat.composer.knowledge_not_allowed') }}</span>
						<template v-else>
							<span v-if="base.description" class="line-clamp-2 wrap-anywhere" :title="base.description">{{ base.description }}</span>
							<span class="block wrap-anywhere">{{ summary(base) }}</span>
						</template>
					</span>
					<ShadCheckbox :model-value="selected" :disabled="!allowed && !selected" :aria-label="base.name" @update:model-value="emit('toggle', base.id)" />
				</label>
				<p v-if="!visible.length" class="p-4 text-center text-sm text-muted-foreground" role="status">{{ store.getTranslation('assignments.no_results') }}</p>
			</div>
		</div>
	</section>
</template>

<script setup lang="ts">
import {BookOpen, Database, LockKeyhole, Search} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import type {KnowledgeBaseResponse} from '~/types/generated/KnowledgeBaseResponse';

const props = defineProps<{
	options: {base: KnowledgeBaseResponse; selected: boolean; allowed: boolean}[];
	attachedCount: number;
}>();
const emit = defineEmits<{toggle: [id: string]}>();
const store = useMainStore();
const title = computed(() => store.getTranslation('chat.composer.knowledge'));
const query = ref('');
const searchable = computed(() => props.options.length > 4);
const visible = computed(() => {
	const search = query.value.trim().toLowerCase();
	if (!searchable.value || !search) return props.options;
	return props.options.filter(({base}) => [base.name, base.description, base.team_name].some(text => text?.toLowerCase().includes(search)));
});

function summary(base: KnowledgeBaseResponse) {
	const scope = base.team_name || store.getTranslation(`knowledge.list.scope_${base.scope}`);
	const source = base.mode === 'managed' ? store.getTranslation('knowledge.list.documents_count', {count: base.document_count}) : store.getTranslation('knowledge.list.mode_external');
	return `${scope} · ${source}`;
}
</script>
