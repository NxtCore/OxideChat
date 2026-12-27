import {View, Text, Scroll} from 'nsh';
import {useEmit, each} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlButton} from '../../ui/html';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadInput, ShadButton, ShadBadge} from '../../ui';
import {Archive, Layers, Loader2, MessageSquare, Search} from '../../lib/icons';
import {nextTick, onBeforeUnmount, ref, watch} from '../../lib/vue';
import {useRouter} from '../../lib/nuxt';
import {useMainStore} from '../../stores';
import {useWorkspaceStore} from '../../stores/workspaceStore';
import {searchChats} from '../../composables/api/chats';
import type {ChatSearchResult} from '../../../frontend/types/chat';
import {appendUnique} from '../../../frontend/utils/chatList';
import {formatDate} from '../../utils/format';
import {splitHighlightSegments} from '../../../frontend/utils/searchHighlight';
import type {ComponentProps} from '../../lib/vue';

export default function ChatSearchModal(props: {open: boolean} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const workspaceStore = useWorkspaceStore();
	const router = useRouter();

	const inputRef = ref<any>(null);
	const listRef = ref<HTMLElement | null>(null);
	const query = ref('');
	const results = ref<ChatSearchResult[]>([]);
	const loading = ref(false);
	const loadingMore = ref(false);
	const errorMessage = ref<string | null>(null);
	const selectedIndex = ref(0);
	const page = ref(1);
	const hasMore = ref(false);
	const searchAllWorkspaces = ref(false);
	const includeArchived = ref(false);

	let debounceTimer: ReturnType<typeof setTimeout> | null = null;
	let requestCounter = 0;

	function focusInput() {
		nextTick(() => {
			const el = inputRef.value?.$el ?? inputRef.value;
			if (el && typeof el.focus === 'function') {
				el.focus();
			} else if (el && typeof el.querySelector === 'function') {
				el.querySelector('input')?.focus();
			}
		});
	}

	function invalidateRequest() {
		requestCounter++;
		if (debounceTimer) {
			clearTimeout(debounceTimer);
			debounceTimer = null;
		}
		loading.value = false;
		loadingMore.value = false;
	}

	function resetSearchState() {
		invalidateRequest();
		results.value = [];
		hasMore.value = false;
		errorMessage.value = null;
		selectedIndex.value = 0;
		page.value = 1;
	}

	function scheduleSearch() {
		resetSearchState();
		if (!query.value.trim()) return;
		loading.value = true;
		debounceTimer = setTimeout(() => {
			debounceTimer = null;
			runSearch(1, false);
		}, 220);
	}

	function toggleWorkspaceScope() {
		searchAllWorkspaces.value = !searchAllWorkspaces.value;
		scheduleSearch();
	}

	function toggleIncludeArchived() {
		includeArchived.value = !includeArchived.value;
		scheduleSearch();
	}

	async function runSearch(targetPage: number, append: boolean) {
		const trimmed = query.value.trim();
		if (!trimmed) {
			resetSearchState();
			return;
		}

		const seq = ++requestCounter;
		errorMessage.value = null;
		if (append) {
			loadingMore.value = true;
		} else {
			loading.value = true;
		}

		try {
			const data = await searchChats({
				q: trimmed,
				page: targetPage,
				size: 20,
				workspace_id: (!searchAllWorkspaces.value && workspaceStore.activeWorkspaceId) || undefined,
				include_archived: includeArchived.value,
			});
			if (seq !== requestCounter) return;
			if (append) {
				appendUnique(results.value, data.items, result => result.chat.id);
			} else {
				results.value = data.items;
				selectedIndex.value = 0;
			}
			page.value = targetPage;
			hasMore.value = data.has_more;
		} catch (e) {
			if (seq !== requestCounter) return;
			console.error('Chat search failed:', e);
			errorMessage.value = store.getTranslation('chat.search.error');
		} finally {
			if (seq === requestCounter) {
				loading.value = false;
				loadingMore.value = false;
			}
		}
	}

	function loadMore() {
		if (!hasMore.value || loadingMore.value) return;
		runSearch(page.value + 1, true);
	}

	function openResult(item: ChatSearchResult) {
		emit('update:open', false);
		router.push(`/chats/${item.chat.id}`);
	}

	function select(index: number) {
		if (results.value.length === 0) return;
		selectedIndex.value = (index + results.value.length) % results.value.length;
		listRef.value?.children[selectedIndex.value]?.scrollIntoView({block: 'nearest'});
	}

	function handleInputKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			select(selectedIndex.value + 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			select(selectedIndex.value - 1);
		} else if (event.key === 'Enter') {
			const selected = results.value[selectedIndex.value];
			if (selected) {
				event.preventDefault();
				openResult(selected);
			}
		} else if (event.key === 'Escape') {
			emit('update:open', false);
		}
	}

	watch(
		() => props.open,
		isOpen => {
			if (isOpen) {
				resetSearchState();
				searchAllWorkspaces.value = !workspaceStore.activeWorkspaceId;
				focusInput();
				if (query.value.trim()) {
					runSearch(1, false);
				}
			} else {
				invalidateRequest();
			}
		}
	);

	watch(query, () => {
		scheduleSearch();
	});

	onBeforeUnmount(invalidateRequest);

	return (
		<ShadDialog
			open={props.open}
			onUpdateOpen={($event: any) => {
				emit('update:open', $event);
			}}
		>
			<ShadDialogContent class='sm:max-w-[600px] p-0 gap-0 overflow-hidden'>
				<View class='block' testID='chat-search-modal'>
					<ShadDialogHeader class={cx('sr-only')}>
						<ShadDialogTitle>
							<Text>{store.getTranslation('chat.search.title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('chat.search.description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<View class='flex items-center gap-2 border-b border-border px-4 py-3 pr-12'>
						<Search class='h-4 w-4 shrink-0 text-muted-foreground' />
						<ShadInput
							class='border-border h-8 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0'
							ref={(el: any) => {
								inputRef.value = dom(el);
							}}
							modelValue={query.value}
							onUpdateModelValue={($value: any) => {
								query.value = $value;
							}}
							testID='chat-search-input'
							placeholder={store.getTranslation('chat.search.placeholder')}
							onKeydown={handleInputKeydown}
						/>
						<If when={loading.value}>
							<Loader2 class='h-4 w-4 shrink-0 animate-spin text-muted-foreground' />
						</If>
					</View>
					<View class='flex flex-wrap items-center gap-2 border-b border-border bg-muted/30 px-4 py-2 text-xs'>
						<If when={workspaceStore.activeWorkspaceId}>
							<ShadButton
								class='h-7 px-2.5 text-xs'
								size='sm'
								variant={searchAllWorkspaces.value ? 'outline' : 'secondary'}
								testID='chat-search-workspace-toggle'
								onClick={toggleWorkspaceScope}
							>
								<Layers class='mr-1.5 h-3.5 w-3.5' />
								<Text class='shrink min-w-auto'>
									{searchAllWorkspaces.value
										? store.getTranslation('chat.search.all_workspaces')
										: workspaceStore.activeWorkspace?.name || store.getTranslation('chat.search.current_workspace')}
								</Text>
							</ShadButton>
						</If>
						<ShadButton
							class='h-7 px-2.5 text-xs'
							size='sm'
							variant={includeArchived.value ? 'secondary' : 'outline'}
							testID='chat-search-archived-toggle'
							onClick={toggleIncludeArchived}
						>
							<Archive class='mr-1.5 h-3.5 w-3.5' />
							<Text class='shrink min-w-auto'>{store.getTranslation('chat.search.include_archived')}</Text>
						</ShadButton>
					</View>
					<Scroll keyboardShouldPersistTaps='handled' class={cx('max-h-[55vh]')} contentClass='block p-2' testID='chat-search-results'>
						<If
							when={errorMessage.value && results.value.length === 0}
							else={
								<If
									when={!query.value.trim()}
									else={
										<If
											when={loading.value && results.value.length === 0}
											else={
												<If
													when={results.value.length === 0}
													else={
														<View
															class='block space-y-1'
															ref={(el: any) => {
																listRef.value = dom(el);
															}}
														>
															<Each of={each(results.value)} key={(item, index) => item.chat.id}>
																{(item, index) => (
																	<HtmlButton
																		class={cx(
																			'flex w-full flex-col items-start gap-1 rounded-md px-3 py-2.5 text-left transition-colors',
																			index() === selectedIndex.value ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60'
																		)}
																		type='button'
																		testID='chat-search-result-item'
																		onMousemove={() => {
																			selectedIndex.value = index();
																		}}
																		onClick={() => {
																			openResult(item());
																		}}
																	>
																		<View class='shrink flex w-full items-center gap-2'>
																			<MessageSquare class='h-4 w-4 shrink-0 text-muted-foreground' />
																			<Text class='shrink truncate text-sm font-medium text-foreground'>
																				<Each
																					of={each(
																						splitHighlightSegments(
																							item().highlights.title ||
																								item().chat.title ||
																								store.getTranslation('chat.list.new_chat')
																						)
																					)}
																					key={(seg, segIdx) => segIdx}
																				>
																					{(seg, segIdx) => (
																						<If when={seg().highlighted} else={<>{seg().text}</>}>
																							<Text
																								class='rounded bg-primary/20 px-0.5 text-foreground'
																								web={{element: 'mark'}}
																							>
																								{seg().text}
																							</Text>
																						</If>
																					)}
																				</Each>
																			</Text>
																			<If when={item().chat.is_archived}>
																				<ShadBadge class='shrink-0 text-[10px]' variant='secondary'>
																					<Text class='shrink min-w-auto'>
																						{store.getTranslation('chat.search.archived_badge')}
																					</Text>
																				</ShadBadge>
																			</If>
																			<Text class='min-w-auto ml-auto shrink-0 text-xs text-muted-foreground'>
																				{formatDate(item().chat.updated_at)}
																			</Text>
																		</View>
																		<If when={item().highlights.snippet}>
																			<Text class='shrink line-clamp-2 pl-6 text-xs text-muted-foreground' web={{element: 'p'}}>
																				<Each
																					of={each(splitHighlightSegments(item().highlights.snippet.replace(/\s+/g, ' ')))}
																					key={(seg, segIdx) => segIdx}
																				>
																					{(seg, segIdx) => (
																						<If when={seg().highlighted} else={<>{seg().text}</>}>
																							<Text
																								class='rounded bg-primary/20 px-0.5 font-medium text-foreground'
																								web={{element: 'mark'}}
																							>
																								{seg().text}
																							</Text>
																						</If>
																					)}
																				</Each>
																			</Text>
																		</If>
																	</HtmlButton>
																)}
															</Each>
															<If when={errorMessage.value}>
																<Text class='px-3 pt-2 text-center text-sm text-destructive' testID='chat-search-more-failed'>
																	{errorMessage.value}
																</Text>
															</If>
															<If when={hasMore.value}>
																<View class='block pt-2 text-center'>
																	<Text>
																		<ShadButton size='sm' variant='ghost' disabled={loadingMore.value} onClick={loadMore}>
																			<If when={loadingMore.value}>
																				<Loader2 class='mr-2 h-3.5 w-3.5 animate-spin' />
																			</If>
																			<Text class='shrink min-w-auto'>
																				{loadingMore.value
																					? store.getTranslation('chat.list.loading_more')
																					: store.getTranslation('chat.list.load_more')}
																			</Text>
																		</ShadButton>
																	</Text>
																</View>
															</If>
														</View>
													}
												>
													<Text class='px-4 py-10 text-center text-sm text-muted-foreground'>
														{store.getTranslation('chat.search.no_results')}
													</Text>
												</If>
											}
										>
											<View class='block space-y-2 p-2'>
												<Each of={each(3)} key={i => i}>
													{i => <View class='block h-14 animate-pulse rounded-md bg-muted' />}
												</Each>
											</View>
										</If>
									}
								>
									<Text class='px-4 py-10 text-center text-sm text-muted-foreground'>{store.getTranslation('chat.search.initial_hint')}</Text>
								</If>
							}
						>
							<Text class='px-4 py-8 text-center text-sm text-destructive'>{errorMessage.value}</Text>
						</If>
					</Scroll>
					<Text class='border-t border-border bg-muted/20 px-4 py-2 text-[11px] text-muted-foreground'>
						{store.getTranslation('chat.search.keyboard_hint')}
					</Text>
				</View>
			</ShadDialogContent>
		</ShadDialog>
	);
}
