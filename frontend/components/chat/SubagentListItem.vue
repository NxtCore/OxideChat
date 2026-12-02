<template>
	<NuxtLink
		:to="`/chats/${agent.id}`"
		data-testid="sidebar-subagent"
		:data-status="status"
		class="ml-6 flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs transition-colors"
		:class="active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'"
		:title="store.getTranslation(`subagents.status.${status}`)"
	>
		<Loader2 v-if="status === 'running'" class="h-3 w-3 shrink-0 animate-spin text-primary" />
		<Bot v-else class="h-3 w-3 shrink-0" :class="subagentStatusClass(status)" />
		<span class="flex-1 truncate">{{ agent.title || agent.agent }}</span>
		<span v-if="modelName" class="max-w-20 shrink-0 truncate opacity-60">{{ modelName }}</span>
		<span v-if="elapsed" class="shrink-0 tabular-nums opacity-60">{{ elapsed }}</span>
	</NuxtLink>
</template>

<script setup lang="ts">
import {Bot, Loader2} from 'lucide-vue-next';
import {useNow} from '@vueuse/core';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useModelStore} from '~/stores/modelStore';
import type {SubagentSummary} from '~/types/chat';
import {formatElapsed, subagentStatusClass} from '~/utils/subagents';

const props = defineProps<{agent: SubagentSummary; active: boolean}>();

const store = useMainStore();
const chatStore = useChatStore();
const modelStore = useModelStore();
const now = useNow({interval: 1000});

const status = computed(() => chatStore.subagentStatus(props.agent.id) ?? props.agent.status);
const modelName = computed(() => (props.agent.model_id ? modelStore.models.find(model => model.id === props.agent.model_id)?.display_name : null));
const elapsed = computed(() => {
	const live = chatStore.subagentLive[props.agent.id];
	if (live) return formatElapsed(live.startedAt, live.finishedAt ?? now.value.getTime());
	if (props.agent.finished_at) return formatElapsed(Date.parse(props.agent.created_at), Date.parse(props.agent.finished_at));
	return null;
});
</script>
