<template>
	<ShadDialog v-model:open="open">
		<ShadDialogContent class="sm:max-w-lg" data-testid="chat-share-dialog">
			<ShadDialogHeader>
				<ShadDialogTitle>{{ store.getTranslation('chat.share.title') }}</ShadDialogTitle>
				<ShadDialogDescription>{{ store.getTranslation('chat.share.description') }}</ShadDialogDescription>
			</ShadDialogHeader>

			<div v-if="loading" class="flex items-center justify-center py-8">
				<Loader2 class="h-5 w-5 animate-spin text-muted-foreground" />
			</div>

			<div v-else class="space-y-4 py-2">
				<div class="space-y-2">
					<p class="text-xs font-medium text-muted-foreground">{{ store.getTranslation('chat.share.visibility') }}</p>
					<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
						<button
							type="button"
							data-testid="share-visibility-authenticated"
							class="flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors"
							:class="visibility === 'authenticated' ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent'"
							:disabled="busy"
							@click="selectVisibility('authenticated')"
						>
							<div class="flex items-center gap-1.5 text-sm font-medium text-foreground">
								<Lock class="h-4 w-4" />
								<span>{{ store.getTranslation('chat.share.visibility_authenticated') }}</span>
							</div>
							<span class="text-xs text-muted-foreground">{{ store.getTranslation('chat.share.visibility_authenticated_desc') }}</span>
						</button>

						<button
							type="button"
							data-testid="share-visibility-public"
							class="flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors"
							:class="visibility === 'public' ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent'"
							:disabled="busy"
							@click="selectVisibility('public')"
						>
							<div class="flex items-center gap-1.5 text-sm font-medium text-foreground">
								<Globe class="h-4 w-4" />
								<span>{{ store.getTranslation('chat.share.visibility_public') }}</span>
							</div>
							<span class="text-xs text-muted-foreground">{{ store.getTranslation('chat.share.visibility_public_desc') }}</span>
						</button>
					</div>
				</div>

				<div v-if="share" class="space-y-3">
					<div class="flex items-center gap-2">
						<ShadInput :model-value="shareUrl" readonly class="font-mono text-xs" data-testid="share-url-input" />
						<ShadButton type="button" variant="secondary" class="shrink-0" data-testid="copy-share-link-btn" @click="copyLink">
							<Check v-if="copied" class="mr-1.5 h-4 w-4 text-primary" />
							<Copy v-else class="mr-1.5 h-4 w-4" />
							{{ copied ? store.getTranslation('chat.share.copied') : store.getTranslation('chat.share.copy') }}
						</ShadButton>
					</div>
					<p class="text-xs text-muted-foreground">
						{{ store.getTranslation('chat.share.snapshot_note') }}
					</p>
				</div>
			</div>

			<ShadDialogFooter class="flex-wrap gap-2 sm:justify-between">
				<template v-if="share">
					<ShadButton type="button" variant="destructive" size="sm" :disabled="busy" data-testid="revoke-share-btn" @click="handleRevoke">
						<Trash2 class="mr-1.5 h-4 w-4" />
						{{ store.getTranslation('chat.share.revoke') }}
					</ShadButton>
					<div class="flex items-center gap-2">
						<ShadButton type="button" variant="outline" size="sm" :disabled="busy" data-testid="refresh-share-btn" @click="handleRefresh">
							<RefreshCw class="mr-1.5 h-4 w-4" :class="busy ? 'animate-spin' : ''" />
							{{ store.getTranslation('chat.share.refresh') }}
						</ShadButton>
						<ShadButton type="button" size="sm" @click="open = false">
							{{ store.getTranslation('common.close') }}
						</ShadButton>
					</div>
				</template>
				<template v-else>
					<div />
					<div class="flex items-center gap-2">
						<ShadButton type="button" variant="outline" @click="open = false">
							{{ store.getTranslation('common.cancel') }}
						</ShadButton>
						<ShadButton type="button" :disabled="busy || loading" data-testid="create-share-btn" @click="handleCreate">
							<Loader2 v-if="busy" class="mr-1.5 h-4 w-4 animate-spin" />
							<Link2 v-else class="mr-1.5 h-4 w-4" />
							{{ store.getTranslation('chat.share.create') }}
						</ShadButton>
					</div>
				</template>
			</ShadDialogFooter>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {Check, Copy, Globe, Link2, Loader2, Lock, RefreshCw, Trash2} from 'lucide-vue-next';
import {createChatShare, getChatShare, revokeChatShare, updateChatShare} from '~/composables/api/shares';
import {useMainStore} from '~/stores';
import type {Chat, ChatShareResponse, ShareVisibility} from '~/types/chat';

const open = defineModel<boolean>('open', {default: false});

const props = defineProps<{
	chat: Chat;
}>();

const store = useMainStore();
const share = ref<ChatShareResponse | null>(null);
const visibility = ref<ShareVisibility>('authenticated');
const loading = ref(false);
const busy = ref(false);
const copied = ref(false);

const shareUrl = computed(() => {
	if (!share.value || typeof window === 'undefined') return '';
	return `${window.location.origin}/share/${share.value.token}`;
});

async function loadShare() {
	loading.value = true;
	copied.value = false;
	try {
		const existing = await getChatShare(props.chat.id);
		share.value = existing;
		visibility.value = existing?.visibility ?? 'authenticated';
	} catch (e: any) {
		store.toast(e?.message || store.getTranslation('errors.generic'), {type: 'error'});
	} finally {
		loading.value = false;
	}
}

watch(open, isOpen => {
	if (isOpen) loadShare();
});

async function selectVisibility(next: ShareVisibility) {
	visibility.value = next;
	if (!share.value || share.value.visibility === next) return;
	busy.value = true;
	try {
		share.value = await updateChatShare(props.chat.id, {visibility: next});
	} catch (e: any) {
		visibility.value = share.value.visibility;
		store.toast(e?.message || store.getTranslation('errors.generic'), {type: 'error'});
	} finally {
		busy.value = false;
	}
}

async function handleCreate() {
	busy.value = true;
	try {
		share.value = await createChatShare(props.chat.id, {visibility: visibility.value});
		await copyLink();
	} catch (e: any) {
		store.toast(e?.message || store.getTranslation('errors.generic'), {type: 'error'});
	} finally {
		busy.value = false;
	}
}

async function handleRefresh() {
	if (!share.value) return;
	busy.value = true;
	try {
		share.value = await updateChatShare(props.chat.id, {refresh_snapshot: true});
		store.toast(store.getTranslation('chat.share.refreshed'), {type: 'success'});
	} catch (e: any) {
		store.toast(e?.message || store.getTranslation('errors.generic'), {type: 'error'});
	} finally {
		busy.value = false;
	}
}

async function handleRevoke() {
	if (!share.value) return;
	busy.value = true;
	try {
		await revokeChatShare(props.chat.id);
		share.value = null;
		store.toast(store.getTranslation('chat.share.revoked'), {type: 'success'});
	} catch (e: any) {
		store.toast(e?.message || store.getTranslation('errors.generic'), {type: 'error'});
	} finally {
		busy.value = false;
	}
}

async function copyLink() {
	if (!shareUrl.value) return;
	try {
		await navigator.clipboard.writeText(shareUrl.value);
		copied.value = true;
		store.toast(store.getTranslation('chat.share.copied'), {type: 'success'});
		setTimeout(() => {
			copied.value = false;
		}, 2000);
	} catch {
		// Clipboard API may be unavailable in non-HTTPS contexts
	}
}
</script>
