<template>
	<div v-if="sources.length" :class="stacked ? 'space-y-2' : 'flex flex-wrap items-center gap-x-1 gap-y-1.5'" data-testid="knowledge-sources">
		<h3 class="text-[13px]" :class="stacked ? 'font-medium' : 'mr-1.5 text-muted-foreground'">{{ text('sources') }}</h3>
		<component
			:is="source.url ? 'a' : 'span'"
			v-for="source in sources"
			:key="`${source.title}:${source.section}`"
			:href="source.url || undefined"
			:target="source.url ? '_blank' : undefined"
			:rel="source.url ? 'noopener noreferrer' : undefined"
			:title="source.text"
			class="flex items-baseline gap-1.5 rounded-md text-[13px] text-foreground transition-colors"
			:class="[stacked ? 'py-0.5' : 'max-w-64 px-1.5 py-0.5', source.url ? 'hover:bg-muted focus-ring-visible' : '']"
			data-testid="knowledge-source-chip"
		>
			<span class="tabular-nums text-muted-foreground">{{ source.n }}</span>
			<span class="truncate">{{ source.title }}{{ source.section ? ` › ${source.section}` : '' }}</span>
		</component>
	</div>
</template>

<script setup lang="ts">
import type {ChatMessageToolCall} from '~/types/chat';
import {knowledgeSources, type KnowledgeSource} from '~/utils/chatActivity';

const props = defineProps<{tools: ChatMessageToolCall[]; stacked?: boolean}>();
const text = useActivityText();
const sources = computed(() => {
	const unique = new Map<string, KnowledgeSource>();
	for (const source of props.tools.flatMap(knowledgeSources)) unique.set(`${source.title}:${source.section}`, source);
	return [...unique.values()];
});
</script>
