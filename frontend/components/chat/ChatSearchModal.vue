<template>
	<ShadDialog :open="open" @update:open="$emit('update:open', $event)">
		<ShadDialogContent class="sm:max-w-[600px] p-0 gap-0 overflow-hidden">
			<div data-testid="chat-search-modal">
			<ShadDialogHeader class="sr-only">
				<ShadDialogTitle>{{ store.getTranslation('chat.search.title') }}</ShadDialogTitle>
				<ShadDialogDescription>{{ store.getTranslation('chat.search.description') }}</ShadDialogDescription>
			</ShadDialogHeader>

			<div class="flex items-center gap-2 border-b border-border px-4 py-3 pr-12">
				<Search class="h-4 w-4 shrink-0 text-muted-foreground" />
				<ShadInput
					ref="inputRef"
					v-model="query"
					data-testid="chat-search-input"
					:placeholder="store.getTranslation('chat.search.placeholder')"
					class="h-8 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0"
					@keydown="handleInputKeydown"
				/>
				<Loader2 v-if="loading" class="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
			</div>

			<div class="flex flex-wrap items-center gap-2 border-b border-border bg-muted/30 px-4 py-2 text-xs">
				<ShadButton
					v-if="workspaceStore.activeWorkspaceId"
					size="sm"
					:variant="searchAllWorkspaces ? 'outline' : 'secondary'"
					class="h-7 px-2.5 text-xs"
					data-testid="chat-search-workspace-toggle"
					@click="toggleWorkspaceScope"
				>
					<Layers class="mr-1.5 h-3.5 w-3.5" />
					{{ searchAllWorkspaces ? store.getTranslation('chat.search.all_workspaces') : (workspaceStore.activeWorkspace?.name || store.getTranslation('chat.search.current_workspace')) }}
				</ShadButton>
				<ShadButton
					size="sm"
					:variant="includeArchived ? 'secondary' : 'outline'"
					class="h-7 px-2.5 text-xs"
					data-testid="chat-search-archived-toggle"
					@click="toggleIncludeArchived"
				>
					<Archive class="mr-1.5 h-3.5 w-3.5" />
					{{ store.getTranslation('chat.search.include_archived') }}
				</ShadButton>
			</div>

			<div class="max-h-[55vh] overflow-y-auto p-2" data-testid="chat-search-results">
				<div v-if="errorMessage" class="px-4 py-8 text-center text-sm text-destructive">
					{{ errorMessage }}
				</div>
				<div v-else-if="!query.trim()" class="px-4 py-10 text-center text-sm text-muted-foreground">
					{{ store.getTranslation('chat.search.initial_hint') }}
				</div>
				<div v-else-if="loading && results.length === 0" class="space-y-2 p-2">
					<div v-for="i in 3" :key="i" class="h-14 animate-pulse rounded-md bg-muted" />
				</div>
				<div v-else-if="results.length === 0" class="px-4 py-10 text-center text-sm text-muted-foreground">
					{{ store.getTranslation('chat.search.no_results') }}
				</div>
				<div v-else class="space-y-1">
					<button
						v-for="(item, index) in results"
						:key="item.chat.id"
						type="button"
						data-testid="chat-search-result-item"
						class="flex w-full flex-col items-start gap-1 rounded-md px-3 py-2.5 text-left transition-colors"
						:class="index === selectedIndex ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60'"
						@mouseenter="selectedIndex = index"
						@click="openResult(item)"
					>
						<div class="flex w-full items-center gap-2">
							<MessageSquare class="h-4 w-4 shrink-0 text-muted-foreground" />
							<span class="truncate text-sm font-medium text-foreground">
								<template v-for="(seg, segIdx) in splitHighlightSegments(item.chat.title || store.getTranslation('chat.list.new_chat'), query)" :key="segIdx">
									<mark v-if="seg.highlighted" class="rounded bg-primary/20 px-0.5 text-foreground">{{ seg.text }}</mark>
									<template v-else>{{ seg.text }}</template>
								</template>
							</span>
							<ShadBadge v-if="item.chat.is_archived" variant="secondary" class="shrink-0 text-[10px]">
								{{ store.getTranslation('chat.search.archived_badge') }}
							</ShadBadge>
							<span class="ml-auto shrink-0 text-xs text-muted-foreground">
								{{ formatDate(item.chat.updated_at) }}
							</span>
						</div>
						<p v-if="item.snippet" class="line-clamp-2 pl-6 text-xs text-muted-foreground">
							<template v-for="(seg, segIdx) in splitHighlightSegments(item.snippet, query)" :key="segIdx">
								<mark v-if="seg.highlighted" class="rounded bg-primary/20 px-0.5 font-medium text-foreground">{{ seg.text }}</mark>
								<template v-else>{{ seg.text }}</template>
							</template>
						</p>
					</button>

					<div v-if="hasMore" class="pt-2 text-center">
						<ShadButton size="sm" variant="ghost" :disabled="loadingMore" @click="loadMore">
							<Loader2 v-if="loadingMore" class="mr-2 h-3.5 w-3.5 animate-spin" />
							{{ loadingMore ? store.getTranslation('chat.list.loading_more') : store.getTranslation('chat.list.load_more') }}
						</ShadButton>
					</div>
				</div>
			</div>

			<div class="border-t border-border bg-muted/20 px-4 py-2 text-[11px] text-muted-foreground">
				{{ store.getTranslation('chat.search.keyboard_hint') }}
			</div>
			</div>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {Archive, Layers, Loader2, MessageSquare, Search, X} from 'lucide-vue-next';
import {nextTick, onBeforeUnmount, onMounted, ref, watch} from 'vue';
import {useRouter} from 'vue-router';
import {useMainStore} from '~/stores';
import {useWorkspaceStore} from '~/stores/workspaceStore';
import type {ChatSearchResult, PaginatedResponse} from '~/types/chat';
import {splitHighlightSegments} from '~/utils/chatExport';

const props = defineProps<{open: boolean}>();
const emit = defineEmits<{(e: 'update:open', value: boolean): void}>();

const store = useMainStore();
const workspaceStore = useWorkspaceStore();
const router = useRouter();

const inputRef = ref<any>(null);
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

function clearQuery() {
	query.value = '';
	results.value = [];
	hasMore.value = false;
	errorMessage.value = null;
	selectedIndex.value = 0;
	focusInput();
}

function toggleWorkspaceScope() {
	searchAllWorkspaces.value = !searchAllWorkspaces.value;
	if (query.value.trim()) {
		runSearch(1, false);
	}
}

function toggleIncludeArchived() {
	includeArchived.value = !includeArchived.value;
	if (query.value.trim()) {
		runSearch(1, false);
	}
}

async function runSearch(targetPage: number, append: boolean) {
	const trimmed = query.value.trim();
	if (!trimmed) {
		results.value = [];
		hasMore.value = false;
		errorMessage.value = null;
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
		const {$customFetch} = useNuxtApp();
		const params = new URLSearchParams({
			q: trimmed,
			page: String(targetPage),
			size: '20',
		});
		if (!searchAllWorkspaces.value && workspaceStore.activeWorkspaceId) {
			params.set('workspace_id', workspaceStore.activeWorkspaceId);
		}
		if (includeArchived.value) {
			params.set('include_archived', 'true');
		}
		const data = await $customFetch<PaginatedResponse<ChatSearchResult>>(`/api/v1/chats/search?${params.toString()}`);
		if (seq !== requestCounter) return;
		if (append) {
			const seen = new Set(results.value.map(r => r.chat.id));
			for (const item of data.items) {
				if (!seen.has(item.chat.id)) {
					seen.add(item.chat.id);
					results.value.push(item);
				}
			}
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

function handleInputKeydown(event: KeyboardEvent) {
	if (event.key === 'ArrowDown') {
		event.preventDefault();
		if (results.value.length > 0) {
			selectedIndex.value = (selectedIndex.value + 1) % results.value.length;
		}
	} else if (event.key === 'ArrowUp') {
		event.preventDefault();
		if (results.value.length > 0) {
			selectedIndex.value = (selectedIndex.value - 1 + results.value.length) % results.value.length;
		}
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

function formatDate(iso: string): string {
	const d = new Date(iso);
	return d.toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined});
}

function handleGlobalKeydown(event: KeyboardEvent) {
	if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.shiftKey && !event.altKey) {
		// Do not hijack shortcut if another modal dialog is already open
		if (!props.open && document.querySelector('[role="dialog"]')) {
			return;
		}
		event.preventDefault();
		emit('update:open', !props.open);
	}
}

watch(
	() => props.open,
	isOpen => {
		if (isOpen) {
			searchAllWorkspaces.value = !workspaceStore.activeWorkspaceId;
			focusInput();
			if (query.value.trim()) {
				runSearch(1, false);
			}
		} else {
			if (debounceTimer) clearTimeout(debounceTimer);
		}
	}
);

watch(query, value => {
	if (debounceTimer) clearTimeout(debounceTimer);
	if (!value.trim()) {
		results.value = [];
		hasMore.value = false;
		errorMessage.value = null;
		selectedIndex.value = 0;
		return;
	}
	debounceTimer = setTimeout(() => {
		runSearch(1, false);
	}, 220);
});

onMounted(() => {
	window.addEventListener('keydown', handleGlobalKeydown);
});

onBeforeUnmount(() => {
	window.removeEventListener('keydown', handleGlobalKeydown);
	if (debounceTimer) clearTimeout(debounceTimer);
});
</script>
