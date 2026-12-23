<template>
	<div class="group relative flex gap-4" :class="isUser && !leftAligned ? 'flex-row-reverse' : ''" data-testid="message" :data-role="message.role">
		<span v-if="design === 'thread' && !blind && chatStore.messages.at(-1)?.id !== message.id" class="absolute left-4 top-8 -bottom-8 w-px bg-border/50" aria-hidden="true" />
		<span v-if="design === 'thread' && !blind && displayParts.some(part => part.type === 'activity')" class="absolute bottom-0 left-4 top-8 w-px bg-border/50" aria-hidden="true" />
		<div v-if="!blind && (design === 'current' || design === 'thread')" class="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full overflow-hidden bg-muted">
			<User v-if="isUser" class="h-4 w-4 text-muted-foreground" />
			<template v-else>
				<div v-if="providerIcon?.type === 'svg'" class="h-full w-full p-1.5 [&>svg]:h-full [&>svg]:w-full" v-html="providerIcon.icon" />
				<img v-else-if="providerIcon?.type === 'png'" :src="providerIcon.icon" class="h-full w-full object-contain p-1.5" alt="Provider icon" />
				<Bot v-else class="h-4 w-4 text-muted-foreground" />
			</template>
		</div>

		<div class="flex min-w-0 flex-1 flex-col gap-2" :class="[isUser && !leftAligned ? 'items-end' : 'items-start', design === 'thread' ? 'pt-1' : '']">
			<ChatActivity v-if="soleActivity" :steps="soleActivity" :live="isStreaming && !message.content" :message="message" @code-click="handleCodeBlockClick" />
			<ReasoningBlock
				v-else-if="!isUser && !hasInterleavedParts && message.reasoning_content"
				v-model:open="showReasoning"
				:html="isStreaming ? undefined : renderedReasoning"
				:blocks="isStreaming ? renderedReasoningBlocks : undefined"
				@code-click="handleCodeBlockClick"
			/>

			<div v-if="!isUser && hasInterleavedParts" class="flex flex-col w-full max-w-3xl" :class="design === 'current' ? 'mt-2 gap-2' : 'gap-3'">
				<template v-for="(part, idx) in displayParts" :key="idx">
					<ChatActivity v-if="part.type === 'activity'" :steps="part.steps" :live="isStreaming && idx === displayParts.length - 1" :message="message" :run="idx" @code-click="handleCodeBlockClick" />
					<ReasoningBlock
						v-else-if="part.type === 'reasoning'"
						:open="isReasoningOpen(idx)"
						:html="part.blocks ? undefined : part.html"
						:blocks="part.blocks"
						@update:open="toggleReasoning(idx)"
						@code-click="handleCodeBlockClick"
					/>
					<template v-else-if="part.type === 'text' && part.segments">
						<template v-for="seg in part.segments" :key="seg.key">
							<div
								v-if="seg.type === 'markdown' && seg.blocks"
								class="prose prose-sm md:prose-base chat-prose dark:prose-invert max-w-3xl"
								@click="handleCodeBlockClick"
							>
								<div v-for="block in seg.blocks" :key="block.key" v-html="block.html" />
							</div>
							<div
								v-else-if="seg.type === 'markdown'"
								class="prose prose-sm md:prose-base chat-prose dark:prose-invert max-w-3xl"
								v-html="seg.html"
								@click="handleCodeBlockClick"
							/>
							<InteractiveUiRenderer
								v-else
								:nodes="seg.nodes"
								:path="seg.key"
								:state="interactiveUi.state.value"
								:initial-state="interactiveUi.initialState.value"
								:disabled="blind || chatStore.isStreaming"
								@update-state="interactiveUi.applyPatch"
								@action="interactiveUi.reviewAction"
							/>
						</template>
					</template>
					<div
						v-else-if="part.type === 'text' && part.blocks"
						class="prose prose-sm md:prose-base chat-prose dark:prose-invert max-w-3xl"
						@click="handleCodeBlockClick"
					>
						<div v-for="block in part.blocks" :key="block.key" v-html="block.html" />
					</div>
					<div
						v-else-if="part.type === 'text'"
						class="prose prose-sm md:prose-base chat-prose dark:prose-invert max-w-3xl"
						v-html="part.html"
						@click="handleCodeBlockClick"
					/>
					<SubagentCard
						v-else-if="part.type === 'subagent' && part.tool"
						:args="part.tool.input_args"
						:output="part.tool.output"
						:error="part.tool.error || undefined"
						:saved-result="part.savedResult"
					/>
					<NuxtLink
						v-else-if="part.type === 'agent_result'"
						:to="`/chats/${part.agentId}`"
						data-testid="subagent-result"
						class="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm transition-colors hover:bg-muted/40"
					>
						<CornerDownLeft class="h-4 w-4 shrink-0 text-muted-foreground" />
						<ModelIcon :icon="part.model?.icon" :provider="part.model?.provider?.name" :model-id="part.model?.model_id" size="h-4 w-4" />
						<span class="truncate font-medium">{{ part.agent }}</span>
						<span class="text-xs" :class="subagentStatusClass(part.status)">{{ store.getTranslation(`subagents.status.${part.status}`) }}</span>
						<ArrowUpRight class="ml-auto h-3.5 w-3.5 text-muted-foreground" />
					</NuxtLink>
					<ToolExecutionDisplay
						v-else-if="part.type === 'tool_call' && part.tool"
						:id="part.tool.tool_call_id"
						:name="part.tool.tool_name"
						:args="part.tool.input_args"
						:output="part.tool.output"
						:error="part.tool.error || undefined"
						:is-executing="!part.tool.output && !part.tool.error"
					/>
					<button
						v-else-if="part.type === 'image'"
						type="button"
						class="w-fit max-w-full overflow-hidden rounded-lg border border-border cursor-pointer hover:opacity-90 transition-opacity focus-ring-visible"
						:aria-label="store.getTranslation('chat.tool_execution.generated_image')"
						@click="openImagePreview(part.url, `${part.imageId}.png`)"
					>
						<img
							:src="part.url"
							class="max-h-96 max-w-full object-contain"
							:alt="store.getTranslation('chat.tool_execution.generated_image')"
						/>
					</button>
				</template>
				<ActivitySources v-if="design !== 'current' && design !== 'inspector' && !isStreaming" :tools="message.tool_calls" />
			</div>

			<div v-else-if="!isUser && message.tool_calls && message.tool_calls.length > 0" class="flex flex-col gap-2 mt-2 w-full max-w-3xl">
				<ToolExecutionDisplay
					v-for="tool in message.tool_calls"
					:key="tool.tool_call_id"
					:id="tool.tool_call_id"
					:name="tool.tool_name"
					:args="tool.input_args"
					:output="tool.output"
					:error="tool.error || undefined"
					:is-executing="!tool.output && !tool.error"
				/>
			</div>

			<div v-if="isUser && attachedImages.length > 0" class="flex gap-2 flex-wrap max-w-3xl mb-2">
				<button
					v-for="img in attachedImages"
					:key="img.image_id"
					type="button"
					class="rounded-lg overflow-hidden border border-border max-w-xs cursor-pointer hover:opacity-90 transition-opacity focus-ring-visible"
					:aria-label="`Preview attached image ${img.image_id}`"
					@click="openImagePreview(img.url, `attached-${img.image_id}.png`)"
				>
					<img :src="img.url" class="max-h-64 object-contain" :alt="`Attached image ${img.image_id}`" />
				</button>
			</div>

			<div v-if="isUser && attachedFiles.length > 0" class="flex max-w-3xl flex-wrap justify-end gap-2">
				<div
					v-for="file in attachedFiles"
					:key="file.attachment_id"
					data-testid="message-attachment"
					class="flex max-w-60 items-center gap-1.5 rounded-lg border border-border bg-muted/50 px-2 py-1 text-xs"
				>
					<FileText class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
					<span class="truncate">{{ file.filename }}</span>
				</div>
			</div>

			<!-- User message content with edit button -->
			<div v-if="isUser && (message.content || !isStreaming)" class="flex min-w-0 flex-col gap-2" :class="[leftAligned ? 'items-start self-stretch' : 'items-end', design === 'current' ? '' : 'relative']">
				<div v-if="!isEditing && isTask" class="w-full max-w-3xl rounded-xl border border-border bg-card" data-testid="subagent-task">
					<div class="border-b border-border px-4 py-2 text-xs text-muted-foreground">
						{{ store.getTranslation('subagents.task') }}<template v-if="chatStore.activeChat?.subagent?.agent"> · {{ chatStore.activeChat.subagent.agent }}</template>
					</div>
					<div class="prose prose-sm md:prose-base chat-prose dark:prose-invert max-w-none px-4 py-2 text-foreground" v-html="renderedContent" @click="handleCodeBlockClick" />
				</div>
				<div
					v-else-if="!isEditing"
					class="prose prose-sm md:prose-base chat-prose dark:prose-invert text-foreground"
					:class="userBubbleClass"
					v-html="renderedContent"
					@click="handleCodeBlockClick"
				/>
				<div v-else class="w-full max-w-3xl">
					<textarea
						ref="editTextarea"
						v-model="editContent"
						:aria-label="store.getTranslation('chat.message_item.edit_message')"
						class="w-full min-h-25 rounded-xl bg-muted/50 px-4 py-2 text-foreground border border-border focus-ring-visible resize-none"
						@keydown.escape="cancelEdit"
					/>
					<div class="flex gap-2 mt-2 justify-end">
						<ShadButton variant="ghost" size="sm" @click="cancelEdit">{{ store.getTranslation('chat.message_item.cancel') }}</ShadButton>
						<ShadButton size="sm" @click="saveEdit">{{ store.getTranslation('chat.message_item.save_and_fork') }}</ShadButton>
					</div>
				</div>
				<div
					v-if="!isEditing && !isStreaming && !chatStore.activeChat?.subagent"
					class="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
					:class="design === 'current' ? 'self-end rounded-lg border border-border/50 bg-popover/80 backdrop-blur-sm p-0.5 shadow-lg' : leftAligned ? 'absolute right-0 top-0 bg-background' : 'absolute right-0 top-full z-10'"
				>
					<template v-if="message.sibling_count > 1">
						<ShadButton
							type="button"
							variant="ghost"
							size="icon"
							class="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50"
							aria-label="Previous version"
							:disabled="message.fork_index <= 1"
							@click="handleForkNavigation('prev')"
						>
							<ChevronLeft class="h-3.5 w-3.5" aria-hidden="true" />
						</ShadButton>
						<span class="min-w-10 text-center text-xs tabular-nums text-muted-foreground select-none"
							>{{ message.fork_index }}/{{ message.sibling_count }}</span
						>
						<ShadButton
							type="button"
							variant="ghost"
							size="icon"
							class="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50"
							aria-label="Next version"
							:disabled="message.fork_index >= message.sibling_count"
							@click="handleForkNavigation('next')"
						>
							<ChevronRight class="h-3.5 w-3.5" aria-hidden="true" />
						</ShadButton>
						<div class="w-px h-4 bg-border/50 mx-0.5" />
					</template>
					<ShadTooltip v-if="isPersisted">
						<ShadTooltipTrigger as-child>
							<ShadButton
								type="button"
								variant="ghost"
								size="icon"
								class="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50"
								:aria-label="store.getTranslation('chat.message_item.edit_message')"
								@click="startEdit"
							>
								<Pencil class="h-3.5 w-3.5" aria-hidden="true" />
							</ShadButton>
						</ShadTooltipTrigger>
						<ShadTooltipContent side="top" :side-offset="8">
							<p class="text-xs">{{ store.getTranslation('chat.message_item.edit_message') }}</p>
						</ShadTooltipContent>
					</ShadTooltip>
					<ShadTooltip>
						<ShadTooltipTrigger as-child>
							<ShadButton
								type="button"
								variant="ghost"
								size="icon"
								class="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50"
								:aria-label="userCopied ? store.getTranslation('chat.message_item.copied') : store.getTranslation('chat.message_item.copy_message')"
								@click="copyUserContent"
							>
								<Check v-if="userCopied" class="h-3.5 w-3.5 text-primary" aria-hidden="true" />
								<Copy v-else class="h-3.5 w-3.5" aria-hidden="true" />
							</ShadButton>
						</ShadTooltipTrigger>
						<ShadTooltipContent side="top" :side-offset="8">
							<p class="text-xs">
								{{ userCopied ? store.getTranslation('chat.message_item.copied') : store.getTranslation('chat.message_item.copy_message') }}
							</p>
						</ShadTooltipContent>
					</ShadTooltip>
					<ShadTooltip v-if="isPersisted">
						<ShadTooltipTrigger as-child>
							<ShadButton
								type="button"
								variant="ghost"
								size="icon"
								class="h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50"
								:aria-label="store.getTranslation('chat.message_item.branch_to_new_chat')"
								@click="handleBranch"
							>
								<GitBranch class="h-3.5 w-3.5" aria-hidden="true" />
							</ShadButton>
						</ShadTooltipTrigger>
						<ShadTooltipContent side="top" :side-offset="8">
							<p class="text-xs">{{ store.getTranslation('chat.message_item.branch_to_new_chat') }}</p>
						</ShadTooltipContent>
					</ShadTooltip>
				</div>
			</div>

			<div
				v-if="isUser && message.blocked"
				role="alert"
				class="flex max-w-3xl items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
				data-testid="message-guard-blocked"
			>
				<ShieldX class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
				<p class="font-medium">{{ store.getTranslation('chat.guard_blocked_title') }}</p>
			</div>

			<div
				v-else-if="message.guard_blocked"
				role="alert"
				class="flex max-w-3xl items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
				data-testid="message-guard-blocked"
			>
				<ShieldX class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
				<div class="space-y-0.5">
					<p class="font-medium">{{ store.getTranslation('chat.guard_blocked_title') }}</p>
					<p>{{ message.guard_blocked }}</p>
				</div>
			</div>

			<!-- Assistant message content -->
			<div
				v-else-if="!isUser && !hasInterleavedParts && hasInteractiveContent && (isStreaming ? framedContent : message.content)"
				class="flex w-full max-w-3xl flex-col gap-2"
			>
				<template v-for="seg in renderedInteractiveSegments" :key="seg.key">
					<div
						v-if="seg.type === 'markdown' && seg.blocks"
						class="prose prose-sm md:prose-base chat-prose dark:prose-invert max-w-3xl"
						@click="handleCodeBlockClick"
					>
						<div v-for="block in seg.blocks" :key="block.key" v-html="block.html" />
					</div>
					<div
						v-else-if="seg.type === 'markdown'"
						class="prose prose-sm md:prose-base chat-prose dark:prose-invert max-w-3xl"
						v-html="seg.html"
						@click="handleCodeBlockClick"
					/>
					<InteractiveUiRenderer
						v-else
						:nodes="seg.nodes"
						:path="seg.key"
						:state="interactiveUi.state.value"
						:initial-state="interactiveUi.initialState.value"
						:disabled="blind || chatStore.isStreaming"
						@update-state="interactiveUi.applyPatch"
						@action="interactiveUi.reviewAction"
					/>
				</template>
			</div>
			<div
				v-else-if="!isUser && !hasInterleavedParts && isStreaming && message.content"
				class="prose prose-sm md:prose-base chat-prose dark:prose-invert max-w-3xl"
				@click="handleCodeBlockClick"
			>
				<div v-for="block in renderedContentBlocks" :key="block.key" v-html="block.html" />
			</div>
			<div
				v-else-if="!isUser && !hasInterleavedParts && (message.content || (!isStreaming && !message.stream_error))"
				class="prose prose-sm md:prose-base chat-prose dark:prose-invert max-w-3xl"
				v-html="renderedContent"
				@click="handleCodeBlockClick"
			/>

			<div v-else-if="!isUser && !hasInterleavedParts && isStreaming && !message.content && !soleActivity" role="status" aria-live="polite" class="flex items-center gap-1 py-2">
				<span class="sr-only">Generating response</span>
				<span class="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/50" aria-hidden="true" />
				<span class="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/50" style="animation-delay: 0.15s" aria-hidden="true" />
				<span class="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/50" style="animation-delay: 0.3s" aria-hidden="true" />
			</div>

			<div
				v-if="!isUser && message.stream_error && !message.guard_blocked"
				role="alert"
				data-testid="message-stream-error"
				class="flex w-full max-w-3xl flex-col gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm text-foreground"
			>
				<div class="flex items-start gap-2.5">
					<AlertCircle class="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
					<div class="min-w-0 flex-1 space-y-0.5">
						<p class="font-medium text-destructive">
							{{ store.getTranslation('chat.stream_error.title') }}
							<span v-if="message.stream_error.code" class="ml-1.5 rounded bg-destructive/15 px-1.5 py-0.5 font-mono text-[11px] font-normal text-destructive/90">
								{{ message.stream_error.code }}
							</span>
						</p>
						<p class="break-words text-sm text-foreground/90" data-testid="stream-error-message">{{ message.stream_error.message }}</p>
					</div>
					<ShadButton
						variant="ghost"
						size="icon"
						class="h-6 w-6 shrink-0 text-muted-foreground hover:text-foreground"
						data-testid="stream-error-dismiss"
						:aria-label="store.getTranslation('chat.stream_error.dismiss')"
						@click="dismissStreamError"
					>
						<X class="h-3.5 w-3.5" />
					</ShadButton>
				</div>
				<div v-if="canRetry" class="flex flex-wrap items-center gap-2 pl-6">
					<ShadButton
						variant="outline"
						size="sm"
						class="h-7 gap-1.5 bg-background/80 text-xs"
						data-testid="stream-error-retry"
						:disabled="chatStore.isStreaming"
						@click="retryTurn(message.id)"
					>
						<RotateCcw class="h-3.5 w-3.5" />
						{{ store.getTranslation('chat.stream_error.retry') }}
					</ShadButton>
					<RetryModelPicker :disabled="chatStore.isStreaming" @select="retryWithModel" />
				</div>
			</div>

			<div v-if="!isUser && !isStreaming && !blind && !message.guard_blocked" class="flex items-center gap-3 mt-1">
				<span v-if="modelDisplayName && !message.routed_model" class="flex items-center gap-1.5 text-muted-foreground" :class="design === 'current' ? 'text-xs' : 'text-[13px]'">
					<ModelIcon v-if="design !== 'current' && design !== 'thread'" :icon="model?.icon" :provider="model?.provider.name" :model-id="model ? providerModelId(model) : undefined" size="h-3.5 w-3.5" />
					{{ modelDisplayName }}
				</span>
				<span v-if="message.routed_model" class="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary" data-testid="message-guard-routed">
					<Shuffle class="h-3 w-3" aria-hidden="true" />
					{{ store.getTranslation('chat.guard_routed', {model: message.routed_model.name}) }}
				</span>
				<MessageActions
					:message="message"
					:model-name="modelDisplayName || undefined"
					:can-regenerate="canRetry"
					:current-index="message.fork_index"
					:sibling-count="message.sibling_count"
					:class="[
						message.stream_error || (design !== 'current' && isLastAssistantMessage) ? 'opacity-100' : 'opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100',
						design === 'current' ? '' : 'border-0! bg-transparent! p-0! shadow-none! backdrop-blur-none!',
					]"
					@navigate="handleForkNavigation"
				/>
			</div>

			<div v-if="interactiveEnabled && interactiveUi.saveFailed.value" role="alert" class="flex items-center gap-2 text-sm text-destructive">
				{{ store.getTranslation('chat.interactive_ui.save_failed') }}
				<ShadButton size="sm" variant="outline" data-testid="interactive-retry" @click="interactiveUi.persistNow">
					{{ store.getTranslation('chat.interactive_ui.retry') }}
				</ShadButton>
			</div>
			<ShadDialog v-if="interactiveEnabled && interactiveUi.pendingMessage.value" open @update:open="open => { if (!open) interactiveUi.pendingMessage.value = '' }">
				<ShadDialogContent>
					<ShadDialogHeader>
						<ShadDialogTitle>{{ store.getTranslation('chat.interactive_ui.review_message') }}</ShadDialogTitle>
					</ShadDialogHeader>
					<pre class="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-sm" data-testid="interactive-preview">{{ interactiveUi.pendingMessage.value }}</pre>
					<ShadDialogFooter>
						<ShadButton variant="outline" data-testid="interactive-cancel" @click="interactiveUi.pendingMessage.value = ''">
							{{ store.getTranslation('common.cancel') }}
						</ShadButton>
						<ShadButton :disabled="chatStore.isStreaming" data-testid="interactive-confirm" @click="interactiveUi.confirmAction">
							{{ store.getTranslation('chat.composer.send') }}
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
			<CodePreview v-if="previewData" :code="previewData.code" :language="previewData.language" :is-open="!!previewData" @close="closePreview" />
			<ImagePreview
				:is-open="showImagePreview"
				:image-url="imagePreviewUrl"
				:filename="imagePreviewFilename"
				:alt-text="imagePreviewFilename || store.getTranslation('chat.tool_execution.generated_image')"
				@close="closeImagePreview"
			/>
		</div>
	</div>
</template>

<script setup lang="ts">
import {User, Bot, ChevronLeft, ChevronRight, Pencil, Copy, Check, GitBranch, FileText, ShieldX, Shuffle, CornerDownLeft, ArrowUpRight, AlertCircle, RotateCcw, X} from 'lucide-vue-next';
import ModelIcon from '~/components/ModelIcon.vue';
import {subagentStatusClass} from '~/utils/subagents';
import {isPersistedMessageId} from '~/utils/chatStream';
import MessageActions from './MessageActions.vue';
import RetryModelPicker from './RetryModelPicker.vue';
import CodePreview from './CodePreview.vue';
import ImagePreview from '~/components/ImagePreview.vue';
import ToolExecutionDisplay from './ToolExecutionDisplay.vue';
import SubagentCard from './SubagentCard.vue';
import ReasoningBlock from './ReasoningBlock.vue';
import ChatActivity from './activity/ChatActivity.vue';
import ActivitySources from './activity/ActivitySources.vue';
import {groupTurn, type RawStep} from '~/utils/chatActivity';
import InteractiveUiRenderer from './interactive/InteractiveUiRenderer.vue';
import {canRenderInteractiveUi, hasInteractiveUi, splitInteractiveSegments, type UiNode} from '~/utils/interactiveUi';
import type {ChatMessage, ChatMessageContentPart, ModelList} from '~/types/chat';
import type {ComposerModel} from '~/types/presets';
import {useChatStore} from '~/stores/chatStore';
import {useModelStore} from '~/stores/modelStore';
import {usePresetStore} from '~/stores/presetStore';
import {isPresetKey, presetAsModel, providerModelId, splitPresetKey} from '~/utils/presets';
import {useIconsStore} from '~/stores/icons';
import {useMainStore} from '~/stores';
import {
	useMarkdown,
	extractCodeForPreview,
	ICON_COPY,
	ICON_CHECK,
	createStreamingBlockCache,
	type RenderedMarkdownBlock,
	type StreamingBlockCache,
} from '~/composables/useMarkdown';
import {sanitizeSvg} from '~/utils/sanitizeSvg';

const store = useMainStore();

const props = defineProps<{
	message: ChatMessage;
	/** An arena answer: no model, icon or actions until the round is decided. */
	blind?: boolean;
}>();

const {design} = useChatDesign();
const chatStore = useChatStore();
const modelStore = useModelStore();
const presetStore = usePresetStore();
const {sendAndStream, retryTurn} = useChatStream();
const iconStore = useIconsStore();
const {renderStreamingBlocks, renderComplete, highlightRevision} = useMarkdown();
const stream = useStreamAnimation(() => store.preferences?.streaming_animation);

// Coalesce streaming markdown renders to at most once per animation frame.
const streamFrameTick = ref(0);
const framedContent = ref(props.message.content || '');
const framedReasoning = ref(props.message.reasoning_content || '');
let streamRafId: number | null = null;

function syncStreamSnapshots() {
	framedContent.value = props.message.content || '';
	framedReasoning.value = props.message.reasoning_content || '';
	streamFrameTick.value += 1;
}

function scheduleStreamFrame() {
	if (typeof requestAnimationFrame === 'undefined') {
		syncStreamSnapshots();
		return;
	}
	if (streamRafId !== null) return;
	streamRafId = requestAnimationFrame(() => {
		streamRafId = null;
		syncStreamSnapshots();
	});
}

function flushStreamFrame() {
	if (streamRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
		cancelAnimationFrame(streamRafId);
		streamRafId = null;
	}
	syncStreamSnapshots();
}

onUnmounted(() => {
	if (streamRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
		cancelAnimationFrame(streamRafId);
		streamRafId = null;
	}
});

const contentBlockCache = createStreamingBlockCache();
const reasoningBlockCache = createStreamingBlockCache();
const partBlockCaches = new Map<number, StreamingBlockCache>();
const segmentBlockCaches = new Map<string, StreamingBlockCache>();

function getSegmentBlockCache(key: string): StreamingBlockCache {
	let cache = segmentBlockCaches.get(key);
	if (!cache) {
		cache = createStreamingBlockCache();
		segmentBlockCaches.set(key, cache);
	}
	return cache;
}

function getPartBlockCache(index: number): StreamingBlockCache {
	let cache = partBlockCaches.get(index);
	if (!cache) {
		cache = createStreamingBlockCache();
		partBlockCaches.set(index, cache);
	}
	return cache;
}

const showReasoning = ref(false);
const previewData = ref<{code: string; language: string} | null>(null);
const showImagePreview = ref(false);
const imagePreviewUrl = ref<string | null>(null);
const imagePreviewFilename = ref<string | undefined>(undefined);

// Edit state
const isEditing = ref(false);
const editContent = ref('');
const editTextarea = ref<HTMLTextAreaElement | null>(null);
const userCopied = ref(false);

const isUser = computed(() => props.message.role === 'user');
const leftAligned = computed(() => design.value === 'thread' || design.value === 'sentence');
const userBubbleClass = computed(() => {
	const bubble = 'max-w-3xl w-fit-content rounded-xl bg-muted/50 px-4 py-2';
	switch (design.value) {
		case 'log':
			return 'max-w-[85%] rounded-2xl rounded-br-md bg-muted px-4 py-2.5';
		case 'thread':
			return 'max-w-none font-medium';
		case 'sheet':
			return 'max-w-[85%] rounded-xl bg-card px-4 py-2.5 ring-1 ring-border/35';
		case 'inspector':
			return 'max-w-[85%] rounded-3xl bg-muted px-5 py-2.5';
		case 'sentence':
			return props.message.content.length < 160 ? 'max-w-none pr-24 text-xl! leading-snug! font-medium text-balance' : 'max-w-none font-medium';
		default:
			return bubble;
	}
});
/** The first message of a subagent chat is the task its main chat gave it. */
const isTask = computed(() => isUser.value && !!chatStore.activeChat?.subagent && chatStore.messages[0]?.id === props.message.id);

const SUBAGENT_CALLS = ['spawn_agent', 'message_agent'];

function subagentId(value: unknown): string | null {
	if (typeof value === 'string') {
		try {
			return subagentId(JSON.parse(value));
		} catch {
			return null;
		}
	}
	return value && typeof value === 'object' && typeof (value as any).agent_id === 'string' ? (value as any).agent_id : null;
}
const isStreaming = computed(() => props.message.id.startsWith('streaming-') && !props.message.stream_error && !props.message.guard_blocked);
const isPersisted = computed(() => isPersistedMessageId(props.message.id));
const canRetry = computed(() => !chatStore.activeChat?.subagent && (isPersisted.value || chatStore.messages.at(-1)?.id === props.message.id));

const attachedImages = computed(() => {
	if (!props.message.content_parts || !Array.isArray(props.message.content_parts)) {
		return [];
	}
	return props.message.content_parts
		.filter(part => part.type === 'image')
		.map(part => ({
			image_id: part.image_id,
			url: fileUrl(part.image_id),
		}));
});

const attachedFiles = computed(() => {
	const parts = props.message.content_parts;
	return Array.isArray(parts) ? parts.filter((part): part is Extract<ChatMessageContentPart, {type: 'file'}> => part.type === 'file') : [];
});

const model = computed(() => {
	if (isUser.value || props.blind) return null;
	const key = props.message.model_key;
	if (!props.message.routed_model && key && isPresetKey(key)) {
		const {key: presetKey, level} = splitPresetKey(key);
		const preset = presetStore.byKey(presetKey);
		const presetModel = preset ? presetAsModel(preset, level) : null;
		if (presetModel) return presetModel;
	}
	return modelStore.models.find(m => m.id === (props.message.routed_model?.id ?? props.message.model_id));
});

watch(
	() => (!model.value && !isUser.value && !props.blind && !props.message.routed_model ? props.message.model_key : null),
	key => {
		if (key) void modelStore.ensureModel(key);
	},
	{immediate: true}
);

const modelDisplayName = computed(() => {
	if (!model.value) return props.message.routed_model?.name ?? null;
	const levelModel = (model.value as ComposerModel).level?.model?.display_name;
	if (levelModel) return `${model.value.display_name} · ${levelModel}`;
	if (model.value.display_name) return model.value.display_name;
	const modelId = props.message.model_id;
	if (modelId?.includes(':')) {
		return modelId.split(':')[1];
	}
	return modelId;
});

const isLastAssistantMessage = computed(() => {
	const messages = chatStore.messages;
	const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant');
	return lastAssistant?.id === props.message.id;
});

const providerIcon = computed(() => {
	if (!model.value) return null;
	if (model.value.icon) {
		return {type: 'svg' as const, icon: sanitizeSvg(model.value.icon)};
	}
	return iconStore.getProviderIcon(model.value.provider.name, providerModelId(model.value));
});

watch(
	[() => props.message.reasoning_content, () => props.message.content],
	([, newContent]) => {
		if (props.message.reasoning_content && isStreaming.value && !props.message.content) {
			showReasoning.value = true;
		}
		if (newContent && showReasoning.value) {
			showReasoning.value = false;
		}
	},
	{immediate: true}
);

type RenderedInteractiveSegment =
	| {key: string; type: 'markdown'; html?: string; blocks?: RenderedMarkdownBlock[]}
	| {key: string; type: 'ui'; nodes: UiNode[]};

const interactiveEnabled = computed(() => !props.blind && !chatStore.activeChat?.subagent && canRenderInteractiveUi(props.message, store.base?.interactive_ui));
const hasInteractiveContent = computed(() => !isUser.value && interactiveEnabled.value && hasInteractiveUi(isStreaming.value ? framedContent.value : props.message.content || ''));

function buildRenderedSegments(text: string, streaming: boolean, cachePrefix: string): RenderedInteractiveSegment[] {
	const segments = splitInteractiveSegments(text, streaming);
	return segments.map(seg => {
		if (seg.type === 'ui') {
			return {key: `${cachePrefix}-ui-${seg.index}`, type: 'ui' as const, nodes: seg.nodes};
		}
		if (streaming) {
			const cacheKey = `${cachePrefix}-md-${seg.index}`;
			const cache = getSegmentBlockCache(cacheKey);
			return {
				key: cacheKey,
				type: 'markdown' as const,
				blocks: renderStreamingBlocks(seg.content, cache, (html, blockIdx) => stream.decorate(`${cacheKey}:${blockIdx}`, html)),
			};
		}
		return {
			key: `${cachePrefix}-md-${seg.index}`,
			type: 'markdown' as const,
			html: renderComplete(seg.content),
		};
	});
}

const renderedInteractiveSegments = computed<RenderedInteractiveSegment[]>(() => {
	if (!hasInteractiveContent.value) return [];
	if (isStreaming.value) {
		void streamFrameTick.value;
		void highlightRevision.value;
		return buildRenderedSegments(framedContent.value, true, 'content');
	}
	void highlightRevision.value;
	return buildRenderedSegments(props.message.content || '', false, 'content');
});

const renderedContent = computed(() => {
	if (!props.message.content) return '';
	if (isStreaming.value) return '';
	return renderComplete(props.message.content);
});

const renderedContentBlocks = computed<RenderedMarkdownBlock[]>(() => {
	if (!isStreaming.value || !framedContent.value) return [];
	void highlightRevision.value;
	const revealed = stream.reveal('content', framedContent.value);
	return renderStreamingBlocks(revealed, contentBlockCache, (html, blockIdx) => stream.decorate(`content:${blockIdx}`, html));
});

const hasInterleavedParts = computed(() => {
	if (isUser.value) return false;
	const parts = props.message.content_parts;
	return Array.isArray(parts) && parts.some(p => p.type === 'tool_call' || p.type === 'agent_result');
});

const partHtmlCache = new Map<number, {text: string; highlightRev: number; html: string}>();

function renderPartComplete(index: number, fullText: string): string {
	const highlightRev = highlightRevision.value;
	const cached = partHtmlCache.get(index);
	if (cached?.text === fullText && cached.highlightRev === highlightRev) return cached.html;
	const html = renderComplete(fullText);
	partHtmlCache.set(index, {text: fullText, highlightRev, html});
	return html;
}

function renderPartStreamingBlocks(index: number, fullText: string, animated: boolean): RenderedMarkdownBlock[] {
	void streamFrameTick.value;
	void highlightRevision.value;
	const text = animated ? stream.reveal(index, fullText) : fullText;
	const cache = getPartBlockCache(index);
	return animated
		? renderStreamingBlocks(text, cache, (markup, blockIdx) => stream.decorate(`part:${index}:${blockIdx}`, markup))
		: renderStreamingBlocks(text, cache);
}

watch(
	() => {
		if (!isStreaming.value) return null;
		const parts = props.message.content_parts;
		const lastPart = Array.isArray(parts) && parts.length > 0 ? parts[parts.length - 1] : null;
		const lastPartLen = lastPart && 'text' in lastPart && typeof lastPart.text === 'string' ? lastPart.text.length : 0;
		return `${props.message.content.length}:${props.message.reasoning_content?.length ?? 0}:${parts?.length ?? 0}:${lastPartLen}`;
	},
	val => {
		if (val !== null) scheduleStreamFrame();
	}
);

watch(isStreaming, streaming => {
	if (!streaming) flushStreamFrame();
});

const orderedParts = computed(() => {
	const parts = props.message.content_parts;
	if (!Array.isArray(parts)) return [];
	const streaming = isStreaming.value;
	if (streaming) void streamFrameTick.value;
	const results = new Map(parts.flatMap(part => (part.type === 'agent_result' ? [[part.agent_id, {status: part.status, result: part.result}] as const] : [])));
	return parts.filter(part => part.type !== 'tool_result' && part.type !== 'file').map((part, index) => {
		if (part.type === 'agent_result') {
			const modelId = chatStore.subagentModelId(part.agent_id);
			return {type: 'agent_result' as const, agentId: part.agent_id, agent: part.agent, status: part.status, result: part.result, model: modelId ? modelStore.models.find(model => model.id === modelId) : undefined};
		}
		if (part.type === 'tool_call') {
			const tool = props.message.tool_calls?.find(tc => tc.tool_call_id === part.id);
			if (SUBAGENT_CALLS.includes(part.name)) {
				const agentId = subagentId(tool?.output) ?? subagentId(tool?.input_args);
				return {type: 'subagent' as const, tool, savedResult: (agentId && results.get(agentId)) || null};
			}
			return {type: 'tool_call' as const, tool, name: part.name};
		}
		if (part.type === 'image') {
			return {
				type: 'image' as const,
				imageId: part.image_id,
				url: fileUrl(part.image_id),
			};
		}
		if (part.type === 'reasoning') {
			if (streaming) {
				return {type: 'reasoning' as const, text: part.text, html: '', blocks: renderPartStreamingBlocks(index, part.text, false)};
			}
			return {type: 'reasoning' as const, text: part.text, html: renderPartComplete(index, part.text), blocks: undefined};
		}
		if (interactiveEnabled.value && hasInteractiveUi(part.text)) {
			return {type: 'text' as const, text: part.text, html: '', blocks: undefined, segments: buildRenderedSegments(part.text, streaming, `part-${index}`)};
		}
		if (streaming) {
			return {type: 'text' as const, text: part.text, html: '', blocks: renderPartStreamingBlocks(index, part.text, true), segments: undefined};
		}
		return {type: 'text' as const, text: part.text, html: renderPartComplete(index, part.text), blocks: undefined, segments: undefined};
	});
});

type OrderedPart = (typeof orderedParts.value)[number];

function rawStep(part: OrderedPart, key: string): RawStep | [] {
	if (part.type === 'reasoning') return {kind: 'thought', key, text: part.text, html: part.html, blocks: part.blocks};
	if (part.type === 'text') return {kind: 'note', key, text: part.text, html: part.html, blocks: part.blocks};
	if (part.type === 'tool_call' && part.tool) return {kind: 'tool', key: part.tool.tool_call_id, tool: {...part.tool, tool_name: part.name}};
	if (part.type === 'subagent' && part.tool) return {kind: 'agent', key: part.tool.tool_call_id, tool: part.tool, savedResult: part.savedResult};
	if (part.type === 'agent_result') return {kind: 'agent_result', key, agentId: part.agentId, agent: part.agent, status: part.status, result: part.result};
	return [];
}

/** The parts as they are shown: the current design keeps every part, the others fold runs of work into one activity. */
const displayParts = computed<(OrderedPart | {type: 'activity'; steps: RawStep[]})[]>(() => {
	if (design.value === 'current') return orderedParts.value;
	const indexed = orderedParts.value.map((part, index) => ({part, key: `part-${index}`})).filter(({part}) => part.type !== 'text' || part.text.trim());
	return groupTurn(indexed, ({part}) => (part.type === 'text' ? (part.segments ? 'content' : 'text') : part.type === 'image' ? 'content' : 'step')).map(block =>
		'steps' in block ? {type: 'activity' as const, steps: block.steps.flatMap(({part, key}) => rawStep(part, key))} : block.part.part
	);
});

/** The activity of an answer without tool calls: its reasoning, or nothing yet while the first words are on their way. */
const soleActivity = computed<RawStep[] | null>(() => {
	if (design.value === 'current' || isUser.value || hasInterleavedParts.value) return null;
	if (props.message.reasoning_content) {
		return [{kind: 'thought', key: 'part-0', text: isStreaming.value ? framedReasoning.value : props.message.reasoning_content, html: isStreaming.value ? undefined : renderedReasoning.value, blocks: isStreaming.value ? renderedReasoningBlocks.value : undefined}];
	}
	return isStreaming.value && !props.message.content ? [] : null;
});

const allMessageUiNodes = computed<UiNode[]>(() => {
	if (isUser.value) return [];
	if (hasInterleavedParts.value) {
		const nodes: UiNode[] = [];
		for (const part of orderedParts.value) {
			if (part.type === 'text' && part.segments) {
				for (const seg of part.segments) {
					if (seg.type === 'ui') nodes.push(...seg.nodes);
				}
			}
		}
		return nodes;
	}
	return renderedInteractiveSegments.value.flatMap(seg => (seg.type === 'ui' ? seg.nodes : []));
});

const interactiveUi = useInteractiveUiMessage(
	() => props.message,
	() => allMessageUiNodes.value,
	() => isStreaming.value,
	() => interactiveEnabled.value
);

const reasoningToggles = ref<Record<number, boolean>>({});

function isReasoningOpen(idx: number): boolean {
	if (idx in reasoningToggles.value) return reasoningToggles.value[idx];
	return isStreaming.value && idx === orderedParts.value.length - 1;
}

function toggleReasoning(idx: number) {
	reasoningToggles.value[idx] = !isReasoningOpen(idx);
}

const renderedReasoning = computed(() => {
	if (!props.message.reasoning_content || isStreaming.value) return '';
	return renderComplete(props.message.reasoning_content);
});

const renderedReasoningBlocks = computed<RenderedMarkdownBlock[]>(() => {
	if (!isStreaming.value || !framedReasoning.value) return [];
	void highlightRevision.value;
	return renderStreamingBlocks(framedReasoning.value, reasoningBlockCache);
});

function handleCodeBlockClick(event: MouseEvent) {
	const target = event.target as HTMLElement;

	const copyBtn = target.closest('.code-block-copy-btn') as HTMLElement | null;
	const previewBtn = target.closest('.code-block-preview-btn') as HTMLElement | null;

	if (copyBtn) {
		const wrapper = copyBtn.closest('.code-block-wrapper');
		const codeEl = wrapper?.querySelector('code');
		if (codeEl) {
			navigator.clipboard.writeText(codeEl.textContent || '');
			copyBtn.classList.add('copied');
			copyBtn.innerHTML = ICON_CHECK;
			setTimeout(() => {
				copyBtn.classList.remove('copied');
				copyBtn.innerHTML = ICON_COPY;
			}, 2000);
		}
	}

	if (previewBtn) {
		const result = extractCodeForPreview(previewBtn);
		if (result) {
			previewData.value = result;
		}
	}

	const imgTag = target.closest('img') as HTMLImageElement | null;
	if (imgTag && imgTag.src) {
		const alt = imgTag.alt || 'image';
		const filename = `${alt.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9-_]/g, '')}.png`;
		openImagePreview(imgTag.src, filename);
	}
}

function closePreview() {
	previewData.value = null;
}

function openImagePreview(url: string, filename?: string) {
	imagePreviewUrl.value = url;
	imagePreviewFilename.value = filename;
	showImagePreview.value = true;
}

function closeImagePreview() {
	showImagePreview.value = false;
	imagePreviewUrl.value = null;
	imagePreviewFilename.value = undefined;
}

function handleForkNavigation(direction: 'prev' | 'next') {
	const forkIndex = Number.isFinite(props.message.fork_index) ? props.message.fork_index : 0;
	const newIndex = direction === 'prev' ? forkIndex - 1 : forkIndex + 1;
	if (!chatStore.activeChat) return;
	if (!Number.isInteger(newIndex) || newIndex < 1) return;
	chatStore.switchFork(chatStore.activeChat.id, props.message.id, newIndex);
}

async function copyUserContent() {
	if (!props.message.content) return;
	await navigator.clipboard.writeText(props.message.content);
	userCopied.value = true;
	setTimeout(() => {
		userCopied.value = false;
	}, 2000);
}

async function handleBranch() {
	if (!chatStore.activeChat) return;
	await chatStore.branchFromMessage(chatStore.activeChat.id, props.message.id);
}

function startEdit() {
	editContent.value = props.message.content;
	isEditing.value = true;
	nextTick(() => {
		editTextarea.value?.focus();
	});
}

function cancelEdit() {
	isEditing.value = false;
	editContent.value = '';
}

function retryWithModel(model: ModelList) {
	modelStore.setSelectedModel(model);
	return retryTurn(props.message.id);
}

async function dismissStreamError() {
	const chatId = chatStore.activeChat?.id;
	if (chatId) chatStore.forgetFailedStream(chatId);
	const hasPartialOutput = Boolean(
		props.message.content ||
		props.message.reasoning_content ||
		props.message.tool_calls?.length ||
		props.message.content_parts?.length
	);
	const replacesAnswer = Boolean(props.message.regenerate_from_message_id);
	if (isPersisted.value || (hasPartialOutput && !replacesAnswer)) {
		props.message.stream_error = null;
		return;
	}
	const prompt = chatStore.messages[chatStore.messages.findIndex(m => m.id === props.message.id) - 1];
	const unsavedPrompt = prompt?.role === 'user' && !isPersistedMessageId(prompt.id) ? prompt : null;
	chatStore.messages = chatStore.messages.filter(m => m.id !== props.message.id && m.id !== unsavedPrompt?.id);
	if (unsavedPrompt) chatStore.stageDraft(unsavedPrompt.content, unsavedPrompt.content_parts ?? undefined);
	if (chatId && replacesAnswer) await chatStore.fetchChat(chatId, {silent: true});
}

async function saveEdit() {
	if (!chatStore.activeChat || editContent.value === props.message.content) {
		cancelEdit();
		return;
	}

	const chatId = chatStore.activeChat.id;
	const newContent = editContent.value;

	// Create the fork with edited content
	const newMessage = await chatStore.editMessage(chatId, props.message.id, newContent);
	cancelEdit();

	if (!newMessage) {
		return;
	}

	// Reload the chat to get the new fork path (messages up to the edited message)
	await chatStore.fetchChat(chatId, {silent: true});

	// Trigger a new generation with the edited message
	// Pass skipUserMessage=true since the edited message already exists in the database
	await sendAndStream(chatId, newContent, undefined, true);
}
</script>

<style scoped>
.prose :deep(img) {
	cursor: pointer;
	transition: opacity 0.2s;
}

.prose :deep(img:hover) {
	opacity: 0.9;
}
</style>
