<template>
	<div v-if="searches.length" class="flex flex-col gap-1.5" data-testid="knowledge-sources">
		<div v-for="search in searches" :key="search.tool.tool_call_id" class="flex flex-wrap items-center gap-x-1 gap-y-1.5">
			<h3 class="mr-1.5 text-[13px] text-muted-foreground">
				{{ store.getTranslation('chat.activity.sources') }}<template v-if="searches.length > 1 && toolTarget(search.tool.input_args)"> · {{ toolTarget(search.tool.input_args) }}</template>
			</h3>
			<SourceLink
				v-for="source in search.sources"
				:key="source.n"
				:url="source.url"
				:title="source.text"
				class="max-w-64 truncate rounded-md px-1.5 py-0.5 text-[13px] text-foreground transition-colors"
				:class="source.url ? 'hover:bg-muted focus-ring-visible' : ''"
				data-testid="knowledge-source-chip"
			>
				<span class="tabular-nums text-muted-foreground">[{{ source.n }}]</span>
				{{ source.title }}{{ source.section ? ` › ${source.section}` : '' }}{{ source.page ? ` (${store.getTranslation('knowledge.search.page', {page: String(source.page)})})` : '' }}
			</SourceLink>
		</div>
	</div>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import type {ChatMessageToolCall} from '~/types/chat';
import {knowledgeSources, toolTarget} from '~/utils/chatActivity';
import SourceLink from './SourceLink.vue';

const props = defineProps<{tools: ChatMessageToolCall[]}>();
const store = useMainStore();
const searches = computed(() => props.tools.map(tool => ({tool, sources: knowledgeSources(tool)})).filter(search => search.sources.length > 0));
</script>
