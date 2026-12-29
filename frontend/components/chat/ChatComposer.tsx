import {window} from '../../lib/browser';
import {View, Text, signal} from 'nsh';
import {useEmit, each, onKeys} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {dismissMobileKeyboard} from '../../lib/screen';
import {cx} from '../../lib/utils';
import {HtmlDiv, HtmlImg, HtmlButton, HtmlInput} from '../../ui/html';
import {ShadTextarea, ShadButton} from '../../ui';
import {ArrowUp, Loader2, X, Paperclip, FileText, Square} from '../../lib/icons';
import {ATTACHMENT_ACCEPT, FILE_MAX_BYTES, fileErrorMessage, postFile} from '../../composables/api/files';
import {useChatStore} from '../../stores/chatStore';
import {useModelStore} from '../../stores/modelStore';
import {usePreferencesStore} from '../../stores/preferencesStore';
import {formatBudgetResetTime, useBudgetStore} from '../../stores/budgetStore';
import {useMainStore} from '../../stores';
import {ADMIN_PROVIDERS_EDIT} from '../../../legacy/types/generated/permissions';
import ModelSelector from './ModelSelector';
import ContextLimitIndicator from './ContextLimitIndicator';
import ReasoningSelector from './ReasoningSelector';
import PresetLevelSelector from './PresetLevelSelector';
import ComposerNotices, {type ComposerNotice} from './ComposerNotices';
import ToolSelector from './ToolSelector';
import McpManagerDialog from '../mcp/McpManagerDialog';
import ComposerCats from './ComposerCats';
import {isPersistedMessageId} from '../../../legacy/utils/chatStream';
import {useMcpSignInResult} from '../../composables/useMcpSignInResult';
import {useRoute, useRuntimeConfig} from '../../lib/nuxt';
import {ref, computed, nextTick, onMounted, onUnmounted, watch} from '../../lib/vue';
import {sessionAbortController} from '../../../legacy/utils/inflight';
import {loadChatDraft, saveChatDraft, clearChatDraft} from '../../../legacy/utils/chatDraft';
import {fileUrl} from '../../composables/api/files';
import {isPresetBudgetBlocked, isArena} from '../../../legacy/utils/presets';
import {decidingBlockingBudget, mostUsedBudget, budgetUsagePercent} from '../../../legacy/utils/budgets';
import type {ComponentProps} from '../../lib/vue';

interface AttachedImage {
	id: string;
	previewUrl: string;
	file?: File;
}

interface AttachedFile {
	id: string;
	filename: string;
	token_count: number;
}

export default function ChatComposer(props: ComponentProps) {
	const emit = useEmit(props);

	const chatStore = useChatStore();
	const modelStore = useModelStore();
	const preferencesStore = usePreferencesStore();
	const budgetStore = useBudgetStore();
	const store = useMainStore();
	useMcpSignInResult();
	const route = useRoute();
	const message = ref('');
	const textareaRef = ref<HTMLTextAreaElement | null>(null);
	const budgetWarningDismissed = ref(false);
	const draftChatId = ref<string | null | undefined>(null);
	const myChatId = computed(() => (route.params.id as string | undefined) ?? null);
	const userId = computed(() => store.auth.user?.id ?? '');

	const attachedImages = ref<AttachedImage[]>([]);
	const documentInputRef = ref<HTMLInputElement | null>(null);

	const attachedFiles = ref<AttachedFile[]>([]);
	const uploadingFiles = ref<{key: string; filename: string}[]>([]);
	const isDragging = ref(false);
	let dragDepth = 0;

	function hydrateDraft(chatId: string | null | undefined) {
		draftChatId.value = chatId;
		message.value = loadChatDraft(userId.value, chatId);
		restorePending();
		nextTick(() => autoResize());
	}

	function restorePending() {
		if (!chatStore.pendingBranchContent && !chatStore.pendingBranchParts) return;
		if (chatStore.pendingBranchChatId !== myChatId.value) return;
		const pending = chatStore.pendingBranchContent;
		if (pending && pending !== message.value.trim()) {
			message.value = message.value.trim() ? `${pending}\n\n${message.value}` : pending;
			nextTick(() => autoResize());
		}
		for (const part of chatStore.pendingBranchParts ?? []) {
			if (part.type === 'image' && part.image_id && !attachedImages.value.some(img => img.id === part.image_id)) {
				attachedImages.value.push({
					id: part.image_id,
					previewUrl: fileUrl(part.image_id, useRuntimeConfig().public.apiBase || ''),
				});
			}
			if (part.type === 'file' && part.attachment_id && !attachedFiles.value.some(file => file.id === part.attachment_id)) {
				attachedFiles.value.push({id: part.attachment_id, filename: part.filename, token_count: 0});
			}
		}
		chatStore.clearPendingBranch();
	}

	onMounted(() => hydrateDraft(chatStore.activeChat?.id));
	watch(() => [chatStore.pendingBranchContent, chatStore.pendingBranchParts, chatStore.pendingBranchChatId], restorePending);
	watch(
		() => chatStore.activeChat?.id,
		chatId => {
			hydrateDraft(chatId);
		}
	);
	watch(message, value => {
		saveChatDraft(userId.value, draftChatId.value, value);
	});

	const supportsImages = computed(() => {
		return modelStore.selectedModel?.input_modalities?.includes('IMAGE') ?? false;
	});

	const canEditProviders = computed(() => store.hasPermission(ADMIN_PROVIDERS_EDIT));
	const noModelSelected = computed(() => !modelStore.selectedModel && (modelStore.noModels || modelStore.loadFailed));

	const selectedModelBudgetBlocked = computed(() => {
		const selected = modelStore.selectedModel;
		if (!selected) return false;
		if (budgetStore.isModelBlocked(selected)) return true;
		return selected.preset ? isPresetBudgetBlocked(selected.preset, budgetStore.isModelBlocked) : false;
	});

	const allModelsBudgetBlocked = computed(
		() => !modelStore.modelsLoading && modelStore.models.length > 0 && modelStore.models.every(model => budgetStore.isModelBlocked(model))
	);
	const hasUnblockedModels = computed(() => modelStore.models.some(model => !budgetStore.isModelBlocked(model)));

	const placeholder = computed(() => {
		if (chatStore.activeChat && chatStore.subagentStatus(chatStore.activeChat.id) === 'running') return store.getTranslation('subagents.working');
		if (modelStore.selectedModel) {
			return store.getTranslation('chat.composer.placeholder_model', {model: modelStore.selectedModel.display_name});
		}
		if (noModelSelected.value && !modelStore.loadFailed) {
			return store.getTranslation(canEditProviders.value ? 'chat.composer.no_model_placeholder_admin' : 'chat.composer.no_model_placeholder_user');
		}
		return store.getTranslation('chat.composer.placeholder_default');
	});

	const arenaSelected = computed(() => isArena(modelStore.selectedModel?.preset));
	const arenaPending = computed(
		() =>
			!chatStore.isStreaming &&
			!!chatStore.arenaRound &&
			!chatStore.arenaRound.decided &&
			chatStore.arenaRound.candidates.some(candidate => isPersistedMessageId(candidate.message.id))
	);

	const localNotices = computed<ComposerNotice[]>(() => {
		const notices: ComposerNotice[] = [];
		const budgets = budgetStore.myStatus?.budgets ?? [];
		const deciding = decidingBlockingBudget(budgets);
		const nearBudget = mostUsedBudget(budgets);
		const nearPercent = nearBudget ? budgetUsagePercent(nearBudget.spent, nearBudget.amount) : 0;
		if (noModelSelected.value) {
			const offerSetup = canEditProviders.value && !modelStore.loadFailed;
			const titleKey = canEditProviders.value ? 'chat.composer.no_model_notice_admin' : 'chat.composer.no_model_notice_user';
			notices.push({
				id: 'no-model',
				testid: 'no-model-notice',
				level: 'warning',
				title: store.getTranslation(modelStore.loadFailed ? 'settings.models.load_error' : titleKey),
				body: null,
				link: null,
				to: offerSetup ? '/settings/providers/new' : null,
				actionLabel: offerSetup ? store.getTranslation('chat.empty_state.add_provider_cta') : null,
				dismissible: false,
				provider_id: null,
			});
		}
		if (selectedModelBudgetBlocked.value || allModelsBudgetBlocked.value) {
			const resetText = formatBudgetResetTime(deciding?.resets_at, deciding?.budget.reset_strategy);
			const title = store.getTranslation(allModelsBudgetBlocked.value ? 'settings.budgets.composer_all_blocked' : 'settings.budgets.composer_blocked', {
				reset: resetText,
			});
			const body = !allModelsBudgetBlocked.value && hasUnblockedModels.value ? store.getTranslation('settings.budgets.other_models_available') : null;
			notices.push({
				id: 'budget-blocked',
				testid: 'budget-blocked-notice',
				level: 'critical',
				title,
				body,
				link: null,
				to: '/settings/usage',
				actionLabel: store.getTranslation('settings.budgets.view_usage'),
				dismissible: false,
				provider_id: null,
			});
		} else if (!budgetWarningDismissed.value && nearBudget && nearPercent >= 90) {
			const resetText = formatBudgetResetTime(nearBudget.resets_at, nearBudget.budget.reset_strategy);
			notices.push({
				id: 'budget-warning',
				testid: 'budget-warning-notice',
				level: 'warning',
				title: store.getTranslation('settings.budgets.composer_near_limit', {
					percent: String(nearPercent),
					reset: resetText,
				}),
				body: null,
				link: null,
				to: '/settings/usage',
				actionLabel: store.getTranslation('settings.budgets.view_usage'),
				dismissible: true,
				provider_id: null,
				onDismiss: () => (budgetWarningDismissed.value = true),
			});
		}
		const fallback = modelStore.presetFallbackNotice;
		if (fallback) {
			notices.push({
				id: 'preset-fallback',
				testid: 'preset-fallback-notice',
				level: 'info',
				title: store.getTranslation(fallback.key, {model: fallback.model}),
				body: null,
				link: null,
				dismissible: true,
				provider_id: null,
				onDismiss: () => (modelStore.presetFallbackNotice = null),
			});
		}
		if (arenaPending.value) {
			notices.push({
				id: 'arena-pick',
				testid: 'arena-pick-to-continue',
				level: 'info',
				title: store.getTranslation('chat.arena.pick_to_continue'),
				body: null,
				link: null,
				dismissible: false,
				provider_id: null,
			});
		}
		return notices;
	});

	const canSend = computed(() => {
		const hasContent = message.value.trim().length > 0 || attachedImages.value.length > 0 || attachedFiles.value.length > 0;
		return hasContent && uploadingFiles.value.length === 0 && modelStore.selectedModel && !chatStore.isStreaming && !arenaPending.value;
	});

	function handleEnter(e: KeyboardEvent) {
		if (!e.shiftKey && canSend.value) {
			e.preventDefault();
			sendMessage();
		}
	}

	async function stopTurn() {
		try {
			await chatStore.stop();
		} catch {
			store.toast(store.getTranslation('chat.composer.stop_failed'), {type: 'error'});
		}
	}

	async function sendMessage() {
		if (!canSend.value) return;
		dismissMobileKeyboard();

		const parts: any[] = [];
		if (message.value.trim()) {
			parts.push({type: 'text', text: message.value.trim()});
		}

		for (const img of attachedImages.value) {
			parts.push({type: 'image', image_id: img.id});
		}
		for (const file of attachedFiles.value) {
			parts.push({type: 'file', attachment_id: file.id, filename: file.filename});
		}

		const activeDraftChatId = chatStore.activeChat?.id;
		const textToSend = message.value.trim();
		clearChatDraft(userId.value, activeDraftChatId);
		message.value = '';
		for (const img of attachedImages.value) {
			URL.revokeObjectURL(img.previewUrl);
		}
		attachedImages.value = [];
		attachedFiles.value = [];
		nextTick(() => autoResize());
		emit('send', textToSend, parts.length > 0 ? parts : undefined);
	}

	function autoResize() {
		const textarea = textareaRef.value instanceof window.HTMLTextAreaElement ? textareaRef.value : textareaRef.value?.$el?.querySelector('textarea');
		if (!textarea) return;
		textarea.style.height = 'auto';
		textarea.style.height = Math.min(textarea.scrollHeight, 200) + 'px';
	}

	const attachAccept = computed(() => (supportsImages.value ? `image/*,${ATTACHMENT_ACCEPT}` : ATTACHMENT_ACCEPT));

	async function handleDocumentSelect(event: Event) {
		const input = event.target as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		input.value = '';
		await attachFiles(files);
	}

	async function uploadFile(file: File, signal: AbortSignal): Promise<AttachedFile | null> {
		if (file.size > FILE_MAX_BYTES) {
			store.toast(store.getTranslation('files.error.too_large'), {type: 'error'});
			return null;
		}
		const pending = {key: crypto.randomUUID(), filename: file.name};
		uploadingFiles.value.push(pending);
		try {
			const stored = await postFile(file, 'chat_attachment', signal);
			return {id: stored.id, filename: stored.filename ?? file.name, token_count: stored.token_count ?? 0};
		} catch (error) {
			if (!signal.aborted) store.toast(fileErrorMessage(error), {type: 'error'});
			return null;
		} finally {
			uploadingFiles.value = uploadingFiles.value.filter(item => item.key !== pending.key);
		}
	}

	async function handlePaste(event: ClipboardEvent) {
		if (!supportsImages.value) return;

		const items = event.clipboardData?.items;
		if (!items) return;

		const images = Array.from(items).flatMap(item => {
			const file = item.type.startsWith('image/') ? item.getAsFile() : null;
			return file ? [file] : [];
		});
		if (!images.length) return;
		event.preventDefault();
		await attachFiles(images);
	}

	function hasFiles(event: DragEvent) {
		return event.dataTransfer?.types.includes('Files') ?? false;
	}

	function handleDragEnter(event: DragEvent) {
		if (!hasFiles(event) || chatStore.isStreaming) return;
		dragDepth++;
		isDragging.value = true;
	}

	function handleDragOver(event: DragEvent) {
		if (!event.dataTransfer) return;
		event.dataTransfer.dropEffect = hasFiles(event) && !chatStore.isStreaming ? 'copy' : 'none';
	}

	function handleDragLeave() {
		if (!isDragging.value) return;
		dragDepth = Math.max(0, dragDepth - 1);
		if (dragDepth === 0) isDragging.value = false;
	}

	async function handleDrop(event: DragEvent) {
		dragDepth = 0;
		isDragging.value = false;
		if (chatStore.isStreaming) return;
		await attachFiles(Array.from(event.dataTransfer?.files ?? []));
	}

	const uploads = new Set<AbortController>();
	onUnmounted(() => {
		for (const upload of uploads) upload.abort();
		for (const image of attachedImages.value) URL.revokeObjectURL(image.previewUrl);
	});

	async function attachFiles(files: File[]) {
		const controller = sessionAbortController();
		const {signal} = controller;
		uploads.add(controller);
		try {
			const images = files.filter(file => file.type.startsWith('image/'));
			if (images.length > 0 && !supportsImages.value) store.toast(store.getTranslation('chat.composer.images_not_supported'), {type: 'error'});
			const documents = files.filter(file => !file.type.startsWith('image/'));
			const uploaded = await Promise.all(documents.map(file => uploadFile(file, signal)));
			if (signal.aborted) return;
			attachedFiles.value.push(...uploaded.filter((file): file is AttachedFile => file !== null));
			for (const file of images) {
				if (signal.aborted || !supportsImages.value) return;
				await uploadImage(file, signal);
			}
		} finally {
			uploads.delete(controller);
			controller.abort();
		}
	}

	async function uploadImage(file: File, signal: AbortSignal) {
		if (file.size > FILE_MAX_BYTES) {
			store.toast(store.getTranslation('files.error.too_large'), {type: 'error'});
			return;
		}
		const previewUrl = URL.createObjectURL(file);
		const pending = {key: crypto.randomUUID(), filename: file.name};
		uploadingFiles.value.push(pending);
		try {
			const stored = await postFile(file, 'image', signal);
			if (signal.aborted) {
				URL.revokeObjectURL(previewUrl);
				return;
			}
			attachedImages.value.push({id: stored.id, previewUrl, file});
		} catch (error) {
			URL.revokeObjectURL(previewUrl);
			if (!signal.aborted) store.toast(fileErrorMessage(error), {type: 'error'});
		} finally {
			uploadingFiles.value = uploadingFiles.value.filter(item => item.key !== pending.key);
		}
	}

	function removeImage(index: number) {
		const img = attachedImages.value[index];
		if (img) {
			URL.revokeObjectURL(img.previewUrl);
		}
		attachedImages.value.splice(index, 1);
	}

	const width = signal(0);
	const narrow = () => width() > 0 && width() < 448;
	const models = () => (
		<View class='shrink flex min-w-0 flex-1 items-center justify-between gap-2'>
			<ModelSelector class='h-8 gap-1.5' />
			<ContextLimitIndicator />
		</View>
	);

	return (
		<View class={cx('shrink min-w-auto block', props.class)}>
			<View class='block mx-auto max-w-3xl' onLayout={event => width.set(event.bounds.size.width)}>
				<HtmlDiv
					class={cx(
						'border-border relative flex flex-col rounded-2xl border bg-card shadow-sm transition-colors [view-transition-name:composer]',
						isDragging.value ? 'border-primary ring-2 ring-primary/30' : 'border-border'
					)}
					testID='chat-composer'
					onDragenter={handleDragEnter}
					onDragover={handleDragOver}
					onDragleave={handleDragLeave}
					onDrop={handleDrop}
				>
					<ComposerCats message={message.value} />
					<ComposerNotices local={localNotices.value} />
					<If when={attachedImages.value.length > 0 || attachedFiles.value.length > 0 || uploadingFiles.value.length > 0}>
						<View class='shrink flex flex-wrap items-center gap-2 px-4 pt-3'>
							<Each of={each(attachedImages.value)} key={(img, idx) => img.id}>
								{(img, idx) => (
									<View class='shrink block group relative h-14 w-14 overflow-hidden rounded-lg border border-border' testID='attached-image'>
										<HtmlImg class='h-full w-full object-cover' src={img().previewUrl} alt='Attached image' />
										<HtmlButton
											class={cx(
												'absolute top-0.5 right-0.5 flex min-h-6 min-w-6 size-6 items-center justify-center rounded-full bg-background/80 opacity-0 transition-opacity pointer-coarse:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 focus-ring-visible'
											)}
											type='button'
											accessibilityLabel={store.getTranslation('chat.composer.remove_attachment', {name: img().file?.name ?? ''})}
											onClick={() => {
												removeImage(idx());
											}}
										>
											<X class='h-3 w-3' accessibilityElementsHidden />
										</HtmlButton>
									</View>
								)}
							</Each>
							<Each of={each(attachedFiles.value)} key={(file, idx) => file.id}>
								{(file, idx) => (
									<View
										class='shrink min-w-auto flex h-8 max-w-60 items-center gap-1.5 rounded-lg border border-border bg-muted/50 pl-2 pr-1 text-xs'
										testID='attached-file'
										accessibilityHint={
											file().token_count
												? store.getTranslation('chat.composer.attachment_tokens', {count: file().token_count.toLocaleString()})
												: file().filename
										}
									>
										<FileText class='h-3.5 w-3.5 shrink-0 text-muted-foreground' accessibilityElementsHidden />
										<Text class='shrink truncate'>{file().filename}</Text>
										<HtmlButton
											class={cx('shrink inline-flex min-h-6 min-w-6 items-center justify-center rounded hover:bg-accent focus-ring-visible')}
											type='button'
											accessibilityLabel={store.getTranslation('chat.composer.remove_attachment', {name: file().filename})}
											onClick={() => {
												attachedFiles.value.splice(idx(), 1);
											}}
										>
											<X class='h-3 w-3' accessibilityElementsHidden />
										</HtmlButton>
									</View>
								)}
							</Each>
							<Each of={each(uploadingFiles.value)} key={file => file.key}>
								{file => (
									<View
										class='shrink min-w-auto flex h-8 max-w-60 items-center gap-1.5 rounded-lg border border-border bg-muted/50 px-2 text-xs text-muted-foreground'
										role='status'
										accessibilityLiveRegion='polite'
										testID='attached-file-uploading'
									>
										<Loader2 class='h-3.5 w-3.5 shrink-0 animate-spin' accessibilityElementsHidden />
										<Text class='shrink truncate'>{store.getTranslation('chat.attachments.uploading', {name: file().filename})}</Text>
									</View>
								)}
							</Each>
						</View>
					</If>
					<ShadTextarea
						class={cx(
							'min-h-15 max-h-50 w-full resize-none overflow-y-auto rounded-none border-none bg-transparent px-4 py-3 text-foreground shadow-none dark:bg-transparent placeholder:text-muted-foreground focus-visible:ring-0'
						)}
						id='chat-composer-textarea'
						ref={(el: any) => {
							textareaRef.value = dom(el);
						}}
						modelValue={message.value}
						onUpdateModelValue={($value: any) => {
							message.value = $value;
						}}
						placeholder={placeholder.value}
						accessibilityLabel={placeholder.value || store.getTranslation('chat.composer.send')}
						rows='1'
						disabled={chatStore.isStreaming || arenaPending.value}
						onKeydown={onKeys('enter.exact', handleEnter)}
						onInput={autoResize}
						onPaste={handlePaste}
					/>
					<If when={narrow()}>
						<View class='px-2 pb-1'>{models()}</View>
					</If>
					<View class='shrink flex items-center justify-between gap-x-2 px-2 pb-2'>
						<View class='min-w-auto flex shrink-0 items-center gap-1'>
							<ShadButton
								class='text-muted-foreground'
								type='button'
								variant='ghost'
								size='icon-sm'
								testID='composer-attach-file'
								accessibilityLabel={store.getTranslation('chat.composer.attach_file')}
								accessibilityHint={store.getTranslation('chat.composer.attach_file')}
								disabled={chatStore.isStreaming}
								onClick={() => {
									documentInputRef.value?.click();
								}}
							>
								<Paperclip class='h-4 w-4' accessibilityElementsHidden />
							</ShadButton>
							<HtmlInput
								class='shrink min-w-auto hidden'
								ref={(el: any) => {
									documentInputRef.value = dom(el);
								}}
								testID='composer-file-input'
								type='file'
								accept={attachAccept.value}
								accessibilityLabel={store.getTranslation('chat.composer.attach_file')}
								multiple
								onChange={handleDocumentSelect}
							/>
							<If when={!arenaSelected.value && modelStore.hasToolCapability(modelStore.selectedModel)}>
								<ToolSelector />
							</If>
						</View>
						<If when={!narrow()}>{models()}</If>
						<View class={cx('flex min-w-0 items-center justify-end gap-2', narrow() ? 'flex-1' : 'max-w-[45%] flex-initial')}>
							<PresetLevelSelector />
							<If
								when={!arenaSelected.value && !modelStore.selectedModel?.level && modelStore.hasConfigurableReasoningCapability(modelStore.selectedModel)}
							>
								<ReasoningSelector />
							</If>
							<If
								when={chatStore.canStop}
								else={
									<ShadButton
										class='rounded-full'
										testID='composer-send'
										size='icon-sm'
										accessibilityLabel={store.getTranslation('chat.composer.send')}
										disabled={!canSend.value}
										onClick={sendMessage}
									>
										<If when={!chatStore.isStreaming} else={<Loader2 class='h-4 w-4 animate-spin' />}>
											<ArrowUp class='h-4 w-4' />
										</If>
									</ShadButton>
								}
							>
								<ShadButton
									class='rounded-full'
									testID='composer-stop'
									size='icon-sm'
									accessibilityLabel={store.getTranslation('chat.composer.stop')}
									accessibilityHint={store.getTranslation('chat.composer.stop')}
									onClick={stopTurn}
								>
									<Square class='h-3.5 w-3.5 fill-current' />
								</ShadButton>
							</If>
						</View>
					</View>
				</HtmlDiv>
				<Text class='mt-2 hidden text-center text-xs text-muted-foreground sm:block' web={{element: 'p'}}>
					{store.getTranslation('chat.composer.hint')}
				</Text>
			</View>
			<McpManagerDialog
				open={preferencesStore.mcpManagerOpen}
				onUpdateOpen={($value: any) => {
					preferencesStore.mcpManagerOpen = $value;
				}}
			/>
		</View>
	);
}
