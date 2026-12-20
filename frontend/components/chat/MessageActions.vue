<template>
	<div class="message-actions flex items-center gap-0.5 rounded-lg border border-border/50 bg-popover/80 backdrop-blur-sm p-0.5 shadow-lg">
		<!-- Fork Navigator -->
		<template v-if="siblingCount > 1">
			<ShadButton
				type="button"
				variant="ghost"
				size="icon"
				class="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50"
				aria-label="Previous version"
				:disabled="currentIndex <= 1"
				@click="$emit('navigate', 'prev')"
			>
				<ChevronLeft class="h-3.5 w-3.5" aria-hidden="true" />
			</ShadButton>
			<span class="min-w-10 text-center text-xs tabular-nums text-muted-foreground select-none">{{ currentIndex }}/{{ siblingCount }}</span>
			<ShadButton
				type="button"
				variant="ghost"
				size="icon"
				class="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50"
				aria-label="Next version"
				:disabled="currentIndex >= siblingCount"
				@click="$emit('navigate', 'next')"
			>
				<ChevronRight class="h-3.5 w-3.5" aria-hidden="true" />
			</ShadButton>
			<div class="w-px h-4 bg-border/50 mx-0.5" />
		</template>

		<ShadTooltip>
			<ShadTooltipTrigger as-child>
				<ShadButton
					type="button"
					variant="ghost"
					size="icon"
					class="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50"
					data-testid="message-action-copy"
					:aria-label="copied ? store.getTranslation('chat.message_actions.copied') : store.getTranslation('chat.message_actions.copy_message')"
					@click="copyContent"
				>
					<Check v-if="copied" class="h-3.5 w-3.5 text-success" aria-hidden="true" />
					<Copy v-else class="h-3.5 w-3.5" aria-hidden="true" />
				</ShadButton>
			</ShadTooltipTrigger>
			<ShadTooltipContent side="top" :side-offset="8">
				<p class="text-xs">{{ copied ? store.getTranslation('chat.message_actions.copied') : store.getTranslation('chat.message_actions.copy_message') }}</p>
			</ShadTooltipContent>
		</ShadTooltip>

		<ShadTooltip v-if="canRegenerate">
			<ShadTooltipTrigger as-child>
				<ShadButton
					type="button"
					variant="ghost"
					size="icon"
					class="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50"
					data-testid="message-action-regenerate"
					:aria-label="store.getTranslation('chat.message_actions.regenerate')"
					@click="regenerate"
				>
					<RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
				</ShadButton>
			</ShadTooltipTrigger>
			<ShadTooltipContent side="top" :side-offset="8">
				<p class="text-xs">{{ store.getTranslation('chat.message_actions.regenerate') }}</p>
			</ShadTooltipContent>
		</ShadTooltip>

		<ShadTooltip v-if="message.arena_round_id">
			<ShadTooltipTrigger as-child>
				<ShadButton
					type="button"
					variant="ghost"
					size="icon"
					class="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50"
					data-testid="message-action-arena"
					:aria-label="store.getTranslation('chat.arena.compare')"
					@click="compareOpen = true"
				>
					<Swords class="h-3.5 w-3.5" aria-hidden="true" />
				</ShadButton>
			</ShadTooltipTrigger>
			<ShadTooltipContent side="top" :side-offset="8">
				<p class="text-xs">{{ store.getTranslation('chat.arena.compare') }}</p>
			</ShadTooltipContent>
		</ShadTooltip>

		<ShadTooltip v-if="!chatStore.activeChat?.subagent && isPersisted">
			<ShadTooltipTrigger as-child>
				<ShadButton
					type="button"
					variant="ghost"
					size="icon"
					class="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50"
					data-testid="message-action-branch"
					:aria-label="store.getTranslation('chat.message_actions.branch_to_new_chat')"
					@click="handleBranch"
				>
					<GitBranch class="h-3.5 w-3.5" aria-hidden="true" />
				</ShadButton>
			</ShadTooltipTrigger>
			<ShadTooltipContent side="top" :side-offset="8">
				<p class="text-xs">{{ store.getTranslation('chat.message_actions.branch_to_new_chat') }}</p>
			</ShadTooltipContent>
		</ShadTooltip>

		<ShadTooltip>
			<ShadTooltipTrigger as-child>
				<ShadButton
					type="button"
					variant="ghost"
					size="icon"
					class="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50"
					data-testid="message-action-info"
					:aria-label="store.getTranslation('chat.message_actions.details')"
				>
					<Info class="h-3.5 w-3.5" aria-hidden="true" />
				</ShadButton>
			</ShadTooltipTrigger>

			<ShadTooltipContent side="top" align="start" :side-offset="8" hide-arrow class="w-64 border bg-popover p-4 text-popover-foreground shadow-md text-wrap" data-testid="message-details">
				<div class="space-y-3">
					<h4 class="font-medium text-foreground text-sm">{{ store.getTranslation('chat.message_actions.details') }}</h4>

					<div v-if="modelName" class="flex justify-between text-xs">
						<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.model') }}</span>
						<span class="text-foreground font-medium">{{ modelName }}</span>
					</div>
					<div v-if="message.reasoning_details?.effort" class="flex justify-between text-xs" data-testid="message-details-effort">
						<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.reasoning_effort') }}</span>
						<span class="text-foreground">{{ effortLabel(message.reasoning_details.effort) }}</span>
					</div>

					<div class="h-px bg-border" />

					<div class="space-y-1">
						<div class="flex justify-between text-xs">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.input_tokens') }}</span>
							<span class="text-foreground">{{ message.usage_details.input_tokens?.toLocaleString() || '-' }}</span>
						</div>
						<div v-if="message.usage_details.cached_input_tokens" class="flex justify-between text-xs" data-testid="message-details-cached">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.cached_input_tokens') }}</span>
							<span class="text-foreground">{{ message.usage_details.cached_input_tokens.toLocaleString() }}</span>
						</div>
						<div v-if="message.usage_details.cache_write_tokens" class="flex justify-between text-xs">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.cache_write_tokens') }}</span>
							<span class="text-foreground">{{ message.usage_details.cache_write_tokens.toLocaleString() }}</span>
						</div>
						<div class="flex justify-between text-xs">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.output_tokens') }}</span>
							<span class="text-foreground">{{ message.usage_details.output_tokens?.toLocaleString() || '-' }}</span>
						</div>
						<div v-if="message.usage_details.reasoning_tokens" class="flex justify-between text-xs">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.reasoning_tokens') }}</span>
							<span class="text-foreground">{{ message.usage_details.reasoning_tokens?.toLocaleString() }}</span>
						</div>
					</div>

					<div class="h-px bg-border" />

					<div class="space-y-1">
						<div class="flex justify-between text-xs">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.input_cost') }}</span>
							<span class="text-foreground">{{ formatCost(message.cost_details.input) }}</span>
						</div>
						<div class="flex justify-between text-xs">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.output_cost') }}</span>
							<span class="text-foreground">{{ formatCost(message.cost_details.output) }}</span>
						</div>
						<div v-if="message.cost_details.reasoning" class="flex justify-between text-xs">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.reasoning_cost') }}</span>
							<span class="text-foreground">{{ formatCost(message.cost_details.reasoning) }}</span>
						</div>
						<div class="flex justify-between text-xs font-medium">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.total_cost') }}</span>
							<span class="text-primary">{{ formatCost(message.cost_details.total) }}</span>
						</div>
					</div>

					<div class="h-px bg-border" />

					<div class="space-y-1">
						<div v-if="message.usage_details.time_to_first_token_ms" class="flex justify-between text-xs" data-testid="message-details-ttft">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.time_to_first_token') }}</span>
							<span class="text-foreground">{{ formatLatency(message.usage_details.time_to_first_token_ms) }}</span>
						</div>
						<div class="flex justify-between text-xs">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.response_latency') }}</span>
							<span class="text-foreground">{{ formatLatency(message.usage_details.latency_ms) }}</span>
						</div>
						<div v-if="message.usage_details.reasoning_latency_ms" class="flex justify-between text-xs">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.reasoning_latency') }}</span>
							<span class="text-foreground">{{ formatLatency(message.usage_details.reasoning_latency_ms) }}</span>
						</div>
						<div v-if="tokensPerSecond" class="flex justify-between text-xs" data-testid="message-details-speed">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.tokens_per_second') }}</span>
							<span class="text-foreground">{{ store.getTranslation('chat.message_actions.tokens_per_second_value', {value: tokensPerSecond}) }}</span>
						</div>
					</div>

					<div v-if="message.usage_details.finish_reason || (message.usage_details.steps ?? 0) > 1" class="h-px bg-border" />

					<div v-if="message.usage_details.finish_reason || (message.usage_details.steps ?? 0) > 1" class="space-y-1">
						<div v-if="message.usage_details.finish_reason" class="flex justify-between text-xs" data-testid="message-details-finish">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.finish_reason') }}</span>
							<span :class="message.usage_details.finish_reason === 'length' || message.usage_details.finish_reason === 'content_filter' ? 'text-destructive' : 'text-foreground'">
								{{ store.getTranslation(`chat.message_actions.finish_reasons.${message.usage_details.finish_reason}`) }}
							</span>
						</div>
						<div v-if="(message.usage_details.steps ?? 0) > 1" class="flex justify-between text-xs">
							<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.steps') }}</span>
							<span class="text-foreground">{{ message.usage_details.steps }}</span>
						</div>
					</div>

					<div class="flex justify-between text-xs">
						<span class="text-muted-foreground">{{ store.getTranslation('chat.message_actions.created') }}</span>
						<span class="text-foreground">{{ formatTime(message.created_at) }}</span>
					</div>
				</div>
			</ShadTooltipContent>
		</ShadTooltip>
		<ArenaCompareDialog v-if="message.arena_round_id" v-model:open="compareOpen" :round-id="message.arena_round_id" />
	</div>
</template>

<script setup lang="ts">
import {Copy, Check, RefreshCw, Info, ChevronLeft, ChevronRight, GitBranch, Swords} from 'lucide-vue-next';
import ArenaCompareDialog from './ArenaCompareDialog.vue';
import type {ChatMessage} from '~/types/chat';
import {useChatStore} from '~/stores/chatStore';
import {useMainStore} from '~/stores';
import {messageMarkdown} from '~/utils/interactiveUi';
import {buildRetryParams, isPersistedMessageId} from '~/utils/chatStream';

const store = useMainStore();

const props = defineProps<{
	message: ChatMessage;
	canRegenerate?: boolean;
	modelName?: string;
	currentIndex?: number;
	siblingCount?: number;
}>();

defineEmits<{
	navigate: [direction: 'prev' | 'next'];
}>();

const chatStore = useChatStore();
const {sendAndStream} = useChatStream();
const copied = ref(false);
const compareOpen = ref(false);
const isPersisted = computed(() => isPersistedMessageId(props.message.id));

async function copyContent() {
	if (!props.message.content) return;
	const text = messageMarkdown(props.message, store.base?.interactive_ui, store.getTranslation);
	await navigator.clipboard.writeText(text);
	copied.value = true;
	setTimeout(() => {
		copied.value = false;
	}, 2000);
}

async function regenerate() {
	if (!chatStore.activeChat || chatStore.isStreaming) return;

	const params = buildRetryParams(chatStore.messages, props.message.id);
	if (!params) return;

	const chatId = chatStore.activeChat.id;
	chatStore.messages = chatStore.messages.slice(0, params.sliceIndex);
	await sendAndStream(chatId, params.userMessage.content, params.userMessage.content_parts ?? undefined, params.skipUserMessage, params.regenerateFromMessageId);
	if (chatStore.activeChat?.id === chatId && !chatStore.messages.some(m => m.stream_error)) {
		await chatStore.fetchChat(chatId, {silent: true});
	}
}

async function handleBranch() {
	if (!chatStore.activeChat) return;
	await chatStore.branchFromMessage(chatStore.activeChat.id, props.message.id);
}

function formatCost(cost: string | null): string {
	if (!cost) return '-';
	const value = parseFloat(cost);
	if (value === 0) return '$0';
	if (value < 0.0001) return `$${value.toFixed(6)}`;
	if (value < 0.01) return `$${value.toFixed(4)}`;
	return `$${value.toFixed(2)}`;
}

function formatLatency(ms: number | null): string {
	if (!ms) return '-';
	if (ms < 1000) return `${ms}ms`;
	return `${(ms / 1000).toFixed(2)}s`;
}

const tokensPerSecond = computed(() => {
	const output = props.message.usage_details.output_tokens;
	const generationMs = props.message.usage_details.generation_ms;
	if (!output || !generationMs) return null;
	const perSecond = output / (generationMs / 1000);
	return perSecond.toLocaleString(undefined, {maximumFractionDigits: perSecond < 10 ? 1 : 0});
});

function effortLabel(effort: string): string {
	return store.getTranslation(`chat.reasoning_selector.${effort === 'xhigh' ? 'extra_high' : effort}`);
}

function formatTime(timestamp: string): string {
	return new Date(timestamp).toLocaleString();
}
</script>
