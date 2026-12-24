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
							v-for="option in VISIBILITIES"
							:key="option.value"
							type="button"
							:data-testid="`share-visibility-${option.value}`"
							:aria-pressed="visibility === option.value"
							class="flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors"
							:class="visibility === option.value ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent'"
							:disabled="busy"
							@click="selectVisibility(option.value)"
						>
							<span class="flex items-center gap-1.5 text-sm font-medium text-foreground">
								<component :is="option.icon" class="h-4 w-4" aria-hidden="true" />
								{{ store.getTranslation(`chat.share.visibility_${option.value}`) }}
							</span>
							<span class="text-xs text-muted-foreground">{{ store.getTranslation(`chat.share.visibility_${option.value}_desc`) }}</span>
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
import {errorMessage} from '~/utils/format';

const VISIBILITIES: {value: ShareVisibility; icon: typeof Lock}[] = [
	{value: 'authenticated', icon: Lock},
	{value: 'public', icon: Globe},
];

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

const shareUrl = computed(() => (share.value ? `${window.location.origin}/share/${share.value.token}` : ''));

/** Runs one request, blocks the dialog meanwhile and reports a failure; `false` when it failed. */
async function run(action: () => Promise<void>, pending = busy): Promise<boolean> {
	pending.value = true;
	try {
		await action();
		return true;
	} catch (e) {
		store.toast(errorMessage(e, store.getTranslation('chat.share.error')), {type: 'error'});
		return false;
	} finally {
		pending.value = false;
	}
}

watch(open, isOpen => {
	if (!isOpen) return;
	copied.value = false;
	run(async () => {
		share.value = await getChatShare(props.chat.id);
		visibility.value = share.value?.visibility ?? 'authenticated';
	}, loading);
});

async function selectVisibility(next: ShareVisibility) {
	const previous = visibility.value;
	visibility.value = next;
	if (!share.value || share.value.visibility === next) return;
	const changed = await run(async () => {
		share.value = await updateChatShare(props.chat.id, {visibility: next});
	});
	if (!changed) visibility.value = previous;
}

async function handleCreate() {
	const created = await run(async () => {
		share.value = await createChatShare(props.chat.id, {visibility: visibility.value});
	});
	if (created) await copyLink();
}

async function handleRefresh() {
	await run(async () => {
		share.value = await updateChatShare(props.chat.id, {refresh_snapshot: true});
		store.toast(store.getTranslation('chat.share.refreshed'), {type: 'success'});
	});
}

async function handleRevoke() {
	await run(async () => {
		await revokeChatShare(props.chat.id);
		share.value = null;
		store.toast(store.getTranslation('chat.share.revoked'), {type: 'success'});
	});
}

async function copyLink() {
	copied.value = await store.copyToClipboard(shareUrl.value);
	if (!copied.value) {
		store.toast(store.getTranslation('chat.share.copy_failed'), {type: 'error'});
		return;
	}
	setTimeout(() => (copied.value = false), 2000);
}
</script>
