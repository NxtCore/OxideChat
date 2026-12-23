<template>
	<div v-if="sources.length" class="flex flex-wrap items-center gap-x-1 gap-y-1.5" data-testid="knowledge-sources">
		<h3 class="mr-1.5 text-[13px] text-muted-foreground">{{ store.getTranslation('chat.activity.sources') }}</h3>
		<component
			:is="source.url ? 'a' : 'span'"
			v-for="source in sources"
			:key="`${source.n}:${source.title}:${source.section}`"
			:href="source.url || undefined"
			:target="source.url ? '_blank' : undefined"
			:rel="source.url ? 'noopener noreferrer' : undefined"
			:title="source.text"
			class="max-w-64 truncate rounded-md px-1.5 py-0.5 text-[13px] text-foreground transition-colors"
			:class="source.url ? 'hover:bg-muted focus-ring-visible' : ''"
			data-testid="knowledge-source-chip"
		>
			<span class="tabular-nums text-muted-foreground">[{{ source.n }}]</span>
			{{ source.title }}{{ source.section ? ` › ${source.section}` : '' }}{{ source.page ? ` (${store.getTranslation('knowledge.search.page', {page: String(source.page)})})` : '' }}
		</component>
	</div>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import type {ChatMessageToolCall} from '~/types/chat';
import {knowledgeSources, type KnowledgeSource} from '~/utils/chatActivity';

const props = defineProps<{tools: ChatMessageToolCall[]}>();
const store = useMainStore();
const sources = computed(() => {
	const unique = new Map<string, KnowledgeSource>();
	for (const source of props.tools.flatMap(knowledgeSources)) unique.set(`${source.n}:${source.title}:${source.section}`, source);
	return [...unique.values()];
});
</script>
