<template>
	<div class="mx-auto w-full max-w-4xl px-4 py-8" data-testid="shared-chat-page">
		<div v-if="loading" class="space-y-4">
			<div class="h-8 w-1/3 animate-pulse rounded bg-muted" />
			<div v-for="i in 3" :key="i" class="flex gap-3">
				<div class="h-8 w-8 animate-pulse rounded-full bg-muted" />
				<div class="flex-1 space-y-2">
					<div class="h-4 w-1/4 animate-pulse rounded bg-muted" />
					<div class="h-20 animate-pulse rounded-xl bg-muted" />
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
					<NuxtLink :to="loginRedirectUrl">
						<ShadButton data-testid="share-sign-in-btn">
							{{ store.getTranslation('chat.share.viewer_sign_in') }}
						</ShadButton>
					</NuxtLink>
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
					<time :datetime="shared.snapshot.captured_at">{{ formatDate(shared.snapshot.captured_at) }}</time>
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
						<details v-if="message.reasoning_content" class="mb-3 rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
							<summary class="cursor-pointer select-none font-medium text-foreground/80">Reasoning</summary>
							<div class="prose prose-xs dark:prose-invert mt-2 max-w-none" v-html="renderComplete(message.reasoning_content)" />
						</details>
						<div v-if="message.role === 'user'" class="whitespace-pre-wrap break-words">{{ message.content }}</div>
						<div v-else class="prose prose-sm dark:prose-invert max-w-none break-words" v-html="renderComplete(message.content)" />
					</div>

					<div v-if="message.role === 'user'" class="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
						<User class="h-4 w-4" />
					</div>
				</div>
			</div>
		</article>
	</div>
</template>

<script setup lang="ts">
import {Bot, Globe, Link2Off, Lock, User} from 'lucide-vue-next';
import {getSharedChat} from '~/composables/api/shares';
import {useMainStore} from '~/stores';
import type {SharedChatResponse} from '~/types/chat';

definePageMeta({
	layout: 'share',
});

const route = useRoute();
const store = useMainStore();
const {renderComplete} = useMarkdown();

const token = computed(() => String(route.params.token ?? ''));
const loginRedirectUrl = computed(() => `/auth/login?redirect=${encodeURIComponent(`/share/${token.value}`)}`);

const loading = ref(true);
const status = ref<'ok' | 'auth_required' | 'not_found'>('ok');
const shared = ref<SharedChatResponse | null>(null);

function formatDate(iso: string): string {
	try {
		return new Date(iso).toLocaleString();
	} catch {
		return iso;
	}
}

async function loadSharedChat() {
	loading.value = true;
	shared.value = null;
	try {
		shared.value = await getSharedChat(token.value);
		status.value = 'ok';
	} catch (err: any) {
		const code = err?.statusCode ?? err?.status ?? err?.response?.status;
		status.value = code === 401 ? 'auth_required' : 'not_found';
	} finally {
		loading.value = false;
	}
}

watch(token, () => {
	loadSharedChat();
});

onMounted(() => {
	loadSharedChat();
});
</script>
