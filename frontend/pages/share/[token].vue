<template>
	<div class="mx-auto w-full max-w-4xl px-4 py-8" data-testid="shared-chat-page">
		<div v-if="loading" class="space-y-4">
			<ShadSkeleton class="h-8 w-1/3" />
			<div v-for="i in 3" :key="i" class="flex gap-3">
				<ShadSkeleton class="h-8 w-8 rounded-full" />
				<div class="flex-1 space-y-2">
					<ShadSkeleton class="h-4 w-1/4" />
					<ShadSkeleton class="h-20 rounded-xl" />
				</div>
			</div>
		</div>

		<div v-else-if="status === 'auth_required'" class="mx-auto max-w-md py-16" data-testid="share-auth-required">
			<ShadCard>
				<ShadCardHeader class="text-center">
					<div class="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
						<Lock class="h-6 w-6" />
					</div>
					<ShadCardTitle>{{ store.getTranslation('chat.share.viewer_auth_required_title') }}</ShadCardTitle>
					<ShadCardDescription>{{ store.getTranslation('chat.share.viewer_auth_required_desc') }}</ShadCardDescription>
				</ShadCardHeader>
				<ShadCardContent class="flex justify-center">
					<ShadButton as-child data-testid="share-sign-in-btn">
						<NuxtLink :to="withRedirect('/auth/login', route.path)">{{ store.getTranslation('chat.share.viewer_sign_in') }}</NuxtLink>
					</ShadButton>
				</ShadCardContent>
			</ShadCard>
		</div>

		<div v-else-if="status === 'not_found'" class="mx-auto max-w-md py-16" data-testid="share-not-found">
			<ShadCard>
				<ShadCardHeader class="text-center">
					<div class="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
						<Link2Off class="h-6 w-6" />
					</div>
					<ShadCardTitle>{{ store.getTranslation('chat.share.viewer_not_found_title') }}</ShadCardTitle>
					<ShadCardDescription>{{ store.getTranslation('chat.share.viewer_not_found_desc') }}</ShadCardDescription>
				</ShadCardHeader>
			</ShadCard>
		</div>

		<div v-else-if="status === 'error'" class="mx-auto max-w-md py-16" data-testid="share-error" role="alert">
			<ShadCard>
				<ShadCardHeader class="text-center">
					<div class="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
						<AlertCircle class="h-6 w-6" />
					</div>
					<ShadCardTitle>{{ store.getTranslation('chat.share.viewer_error_title') }}</ShadCardTitle>
					<ShadCardDescription>{{ store.getTranslation('chat.share.viewer_error_desc') }}</ShadCardDescription>
				</ShadCardHeader>
				<ShadCardContent class="flex justify-center">
					<ShadButton data-testid="share-retry" @click="loadSharedChat">{{ store.getTranslation('chat.stream_error.retry') }}</ShadButton>
				</ShadCardContent>
			</ShadCard>
		</div>

		<article v-else-if="shared" class="space-y-6" data-testid="share-snapshot-content">
			<div class="border-b border-border pb-4">
				<div class="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
					<span class="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2.5 py-0.5 font-medium text-foreground">
						<Globe v-if="shared.visibility === 'public'" class="h-3.5 w-3.5" />
						<Lock v-else class="h-3.5 w-3.5" />
						{{
							shared.visibility === 'public'
								? store.getTranslation('chat.share.visibility_public')
								: store.getTranslation('chat.share.visibility_authenticated')
						}}
					</span>
					<span>·</span>
					<time :datetime="shared.snapshot.captured_at">{{ formatDateTime(shared.snapshot.captured_at) }}</time>
				</div>
				<h1 class="text-2xl font-semibold text-foreground" data-testid="share-snapshot-title">
					{{ shared.snapshot.title || store.getTranslation('chat.list.new_chat') }}
				</h1>
			</div>

			<div class="space-y-6">
				<div
					v-for="(message, index) in shared.snapshot.messages"
					:key="index"
					class="flex gap-3"
					:class="message.role === 'user' ? 'justify-end' : 'justify-start'"
					:data-testid="`shared-message-${message.role}`"
				>
					<div v-if="message.role !== 'user'" class="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
						<Bot class="h-4 w-4" />
					</div>

					<div
						class="max-w-[85%] rounded-2xl px-4 py-3 text-sm"
						:class="message.role === 'user' ? 'bg-primary text-primary-foreground' : 'border border-border bg-card text-card-foreground'"
					>
						<div v-if="message.role !== 'user' && message.model_key" class="mb-1.5 text-xs font-medium text-muted-foreground">
							{{ message.model_key }}
						</div>
						<div v-if="message.role === 'user' && message.content" class="whitespace-pre-wrap break-words">{{ message.content }}</div>
						<div v-else-if="message.content" class="prose prose-sm dark:prose-invert max-w-none break-words" v-html="renderMessage(message)" @click="handleCodeBlockClick" />
						<ul v-if="message.image_count > 0 || message.file_names.length > 0" class="mt-1 space-y-1 text-xs italic opacity-80" data-testid="shared-message-omitted">
							<li v-if="message.image_count > 0">{{ store.getTranslation('chat.share.viewer_images', {count: String(message.image_count)}) }}</li>
							<li v-for="(name, fileIndex) in message.file_names" :key="fileIndex" class="break-all">{{ store.getTranslation('chat.share.viewer_file', {name}) }}</li>
						</ul>
					</div>

					<div v-if="message.role === 'user'" class="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
						<User class="h-4 w-4" />
					</div>
				</div>
			</div>
		</article>
		<CodePreview v-if="previewData" :code="previewData.code" :language="previewData.language" is-open @close="closePreview" />
	</div>
</template>

<script setup lang="ts">
import {AlertCircle, Bot, Globe, Link2Off, Lock, User} from 'lucide-vue-next';
import CodePreview from '~/components/chat/CodePreview.vue';
import {getSharedChat} from '~/composables/api/shares';
import {useMainStore} from '~/stores';
import type {SharedChatResponse, SharedMessageSnapshot} from '~/types/chat';
import {formatDateTime} from '~/utils/format';
import {interactiveUiToMarkdown} from '~/utils/interactiveUi';

definePageMeta({
	layout: 'share',
	titleKey: 'chat.share.viewer_badge',
	titleFallback: 'Shared snapshot',
});

const route = useRoute();
const store = useMainStore();
const {renderComplete} = useMarkdown();
const {previewData, handleCodeBlockClick, closePreview} = useCodeBlockActions();

const token = computed(() => String(route.params.token ?? ''));

const loading = ref(true);
const status = ref<'ok' | 'auth_required' | 'not_found' | 'error'>('ok');
const shared = ref<SharedChatResponse | null>(null);

function renderMessage(message: SharedMessageSnapshot): string {
	return renderComplete(message.interactive_ui ? interactiveUiToMarkdown(message.content, null, store.getTranslation) : message.content);
}

async function loadSharedChat() {
	loading.value = true;
	shared.value = null;
	try {
		shared.value = await getSharedChat(token.value);
		status.value = 'ok';
	} catch (e: any) {
		if (e?.statusCode === 401) status.value = 'auth_required';
		else if (e?.statusCode === 404) status.value = 'not_found';
		else status.value = 'error';
	} finally {
		loading.value = false;
	}
}

watch(token, loadSharedChat);

onMounted(loadSharedChat);
</script>
