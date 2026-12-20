<template>
	<div
		data-testid="subagent-card"
		:data-status="status ?? 'running'"
		class="flex flex-col gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-sm transition-colors hover:bg-muted/40"
	>
		<div class="flex items-start gap-2">
			<button
				type="button"
				class="flex min-w-0 flex-1 flex-col gap-1.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
				@click="open"
			>
				<div class="flex items-center gap-2">
					<ModelIcon :icon="model?.icon" :provider="model?.provider?.name" :model-id="model?.model_id" size="h-4 w-4" />
					<span class="truncate font-medium" data-testid="subagent-card-agent">{{ agent }}</span>
					<span class="flex items-center gap-1 text-xs" :class="subagentStatusClass(status)" data-testid="subagent-card-status">
						<Loader2 v-if="status === 'running'" class="h-3 w-3 animate-spin" aria-hidden="true" />
						{{ store.getTranslation(`subagents.status.${status ?? 'running'}`) }}
					</span>
					<span v-if="elapsed" class="text-xs text-muted-foreground">{{ elapsed }}</span>
				</div>
				<p class="line-clamp-2 text-xs text-muted-foreground">{{ task }}</p>
				<p v-if="status === 'running' && live?.activity" class="text-xs text-muted-foreground" data-testid="subagent-card-activity">
					{{ live.activity === 'writing' ? store.getTranslation('subagents.card.writing') : store.getTranslation('subagents.card.using_tool', {tool: live.activity}) }}
				</p>
			</button>
			<ShadButton
				v-if="status === 'running' && agentId && chatStore.activeChat"
				variant="ghost"
				size="sm"
				class="shrink-0 h-6 px-2 text-xs"
				data-testid="subagent-card-cancel"
				@click="chatStore.cancelSubagent(chatStore.activeChat.id, agentId)"
			>
				{{ store.getTranslation('subagents.card.cancel') }}
			</ShadButton>
			<ArrowUpRight v-else class="mt-0.5 shrink-0 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
		</div>
		<p v-if="error" role="alert" class="line-clamp-3 whitespace-pre-wrap border-t border-border pt-1.5 text-xs text-destructive" data-testid="subagent-card-result">{{ error }}</p>
	</div>
</template>

<script setup lang="ts">
import {ArrowUpRight, Loader2} from 'lucide-vue-next';
import ModelIcon from '~/components/ModelIcon.vue';
import {useModelStore} from '~/stores/modelStore';
import {useSharedSecondClock} from '~/composables/useSharedSecondClock';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import type {SubagentStatus} from '~/types/chat';
import {formatElapsed, subagentStatusClass} from '~/utils/subagents';

const props = defineProps<{
	args: unknown;
	output: unknown;
	error?: string;
	savedResult?: {status: SubagentStatus; result: string} | null;
}>();

const store = useMainStore();
const chatStore = useChatStore();
const router = useRouter();
const {announce} = useLiveAnnouncer();

function parse(value: unknown): Record<string, any> {
	if (value && typeof value === 'object') return value as Record<string, any>;
	if (typeof value !== 'string' || !value) return {};
	try {
		return parse(JSON.parse(value));
	} catch {
		return {};
	}
}

const input = computed(() => parse(props.args));
const output = computed(() => parse(props.output));
const agentId = computed<string | null>(() => output.value.agent_id ?? input.value.agent_id ?? null);
const live = computed(() => (agentId.value ? chatStore.subagentLive[agentId.value] : undefined));
const summary = computed(() => chatStore.subagents.find(agent => agent.id === agentId.value));
const modelStore = useModelStore();
const model = computed(() => {
	const id = agentId.value ? chatStore.subagentModelId(agentId.value) : null;
	return id ? modelStore.models.find(entry => entry.id === id) : undefined;
});
const agent = computed(() => live.value?.agent ?? output.value.agent ?? summary.value?.agent ?? store.getTranslation('subagents.card.agent'));
const task = computed(() => input.value.task ?? input.value.message ?? live.value?.task ?? '');
const status = computed<SubagentStatus | null>(() => {
	if (props.error) return 'failed';
	if (!agentId.value) return 'running';
	return live.value?.status ?? props.savedResult?.status ?? chatStore.subagentStatus(agentId.value);
});
const nowMs = useSharedSecondClock(() => Boolean(live.value && live.value.finishedAt == null));
const elapsed = computed(() => {
	if (live.value) return formatElapsed(live.value.startedAt, live.value.finishedAt ?? nowMs.value);
	if (summary.value?.finished_at) return formatElapsed(Date.parse(summary.value.created_at), Date.parse(summary.value.finished_at));
	return null;
});

watch(
	() => [status.value, props.error] as const,
	([nextStatus, nextError], prev) => {
		if (nextError && nextError !== prev?.[1]) {
			announce(`${agent.value}: ${nextError}`, 'assertive');
		} else if (nextStatus && nextStatus !== prev?.[0] && prev?.[0] !== undefined) {
			announce(`${agent.value}: ${store.getTranslation(`subagents.status.${nextStatus}`)}`, 'polite');
		}
	}
);

function open() {
	if (agentId.value) router.push(`/chats/${agentId.value}`);
}
</script>
