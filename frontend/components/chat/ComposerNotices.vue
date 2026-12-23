<template>
	<div v-if="visible.length" class="max-h-[min(30dvh,16rem)] overflow-y-auto rounded-t-[inherit]">
		<div
			v-for="(notice, index) in shown"
			:key="notice.id"
			:data-testid="notice.testid ?? 'composer-notice'"
			:data-level="notice.level"
			:role="notice.level === 'critical' ? 'alert' : 'status'"
			class="flex items-center gap-2 border-b py-2 pr-3 pl-4 text-xs"
			:class="LEVEL_CLASS[notice.level]"
		>
			<component :is="LEVEL_ICON[notice.level]" class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
			<div v-if="notice.source === 'manual'" class="min-w-0 flex-1 wrap-anywhere">
				<p class="font-medium">{{ notice.title }}</p>
				<ChatNoticeBody v-if="notice.body" :body="notice.body" />
			</div>
			<span v-else class="min-w-0 flex-1 truncate" :title="notice.body ? `${notice.title}: ${notice.body}` : notice.title">
				{{ notice.title }}<template v-if="notice.body">: {{ notice.body }}</template>
			</span>
			<NuxtLink v-if="notice.to" :to="notice.to" class="inline-flex shrink-0 items-center gap-1 font-medium underline-offset-2 hover:underline">
				{{ notice.actionLabel || store.getTranslation('notices.details') }}
			</NuxtLink>
			<a v-else-if="notice.link" :href="notice.link" target="_blank" rel="noopener noreferrer" class="inline-flex shrink-0 items-center gap-1 font-medium underline-offset-2 hover:underline">
				{{ notice.actionLabel || store.getTranslation('notices.details') }}
				<ExternalLink class="h-3 w-3" aria-hidden="true" />
			</a>
			<button v-if="index === 0 && visible.length > 1" type="button" data-testid="composer-notices-toggle" class="shrink-0 rounded px-1 font-medium hover:bg-accent focus-ring-visible" @click="expanded = !expanded">
				{{ expanded ? store.getTranslation('notices.less') : store.getTranslation('notices.more', {count: visible.length - 1}) }}
			</button>
			<button v-if="notice.dismissible && notice.level !== 'critical'" type="button" class="flex size-6 shrink-0 items-center justify-center rounded hover:bg-accent focus-ring-visible" :aria-label="store.getTranslation('notices.dismiss')" @click="dismiss(notice)">
				<X class="h-3.5 w-3.5" aria-hidden="true" />
			</button>
		</div>
	</div>
</template>

<script setup lang="ts">
import {useIntervalFn} from '@vueuse/core';
import {ExternalLink, Info, OctagonAlert, TriangleAlert, X} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useModelStore} from '~/stores/modelStore';
import {useNoticeStore} from '~/stores/noticeStore';
import type {Notice, NoticeLevel} from '~/types/notices';

export type ComposerNotice = Pick<Notice, 'id' | 'level' | 'title' | 'body' | 'link' | 'provider_id' | 'dismissible'> &
	Partial<Notice> & {testid?: string; to?: string | null; actionLabel?: string | null; onDismiss?: () => void};

const props = defineProps<{local: ComposerNotice[]}>();

const LEVEL_RANK: Record<NoticeLevel, number> = {critical: 0, warning: 1, info: 2};
const LEVEL_ICON = {info: Info, warning: TriangleAlert, critical: OctagonAlert};
const LEVEL_CLASS: Record<NoticeLevel, string> = {
	info: 'border-border bg-muted/50 text-muted-foreground',
	warning: 'border-warning/30 bg-warning/10 text-foreground',
	critical: 'border-destructive/30 bg-destructive/10 text-destructive',
};

const store = useMainStore();
const modelStore = useModelStore();
const noticeStore = useNoticeStore();
const expanded = ref(false);
const expiryTick = ref(0);
const MAX_TIMEOUT_MS = 2_147_483_647;
let expiryTimer: ReturnType<typeof setTimeout> | null = null;

function clearExpiryTimer() {
	if (expiryTimer !== null) {
		clearTimeout(expiryTimer);
		expiryTimer = null;
	}
}

function scheduleNextExpiry() {
	clearExpiryTimer();
	if (!import.meta.client) return;
	const nowMs = Date.now();
	let earliest = Infinity;
	for (const notice of noticeStore.notices) {
		if (!notice.ends_at) continue;
		const endMs = Date.parse(notice.ends_at);
		if (!Number.isFinite(endMs) || endMs <= nowMs) continue;
		if (endMs < earliest) earliest = endMs;
	}
	if (!Number.isFinite(earliest)) return;
	const delay = Math.min(Math.max(1, earliest - nowMs), MAX_TIMEOUT_MS);
	expiryTimer = setTimeout(() => {
		expiryTimer = null;
		expiryTick.value += 1;
	}, delay);
}

watch([() => noticeStore.notices, expiryTick], scheduleNextExpiry, {immediate: true});
onScopeDispose(clearExpiryTimer);

const visible = computed<ComposerNotice[]>(() => {
	void expiryTick.value;
	const nowMs = Date.now();
	const model = modelStore.selectedModel;
	const blind = isArena(model?.preset);
	const server = noticeStore.notices.filter(notice => {
		if (notice.dismissible && noticeStore.isDismissed(notice)) return false;
		if (notice.ends_at && Date.parse(notice.ends_at) <= nowMs) return false;
		if (notice.provider_id) return !blind && notice.provider_id === model?.provider.id;
		if (!notice.model_ids?.length && !notice.provider_ids?.length && !notice.preset_ids?.length) return true;
		if (model?.preset && notice.preset_ids?.includes(model.preset.id)) return true;
		return model && !blind && (notice.model_ids?.includes(baseModelId(model)) || notice.provider_ids?.includes(model.provider.id));
	});
	const pinned = props.local.filter(notice => !notice.dismissible);
	const remaining = [...props.local.filter(notice => notice.dismissible), ...server];
	return [...pinned, ...remaining.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level])];
});
const shown = computed(() => (expanded.value ? visible.value : visible.value.slice(0, 1)));

function dismiss(notice: ComposerNotice) {
	if (notice.onDismiss) notice.onDismiss();
	else noticeStore.dismiss(notice);
}

function refresh() {
	noticeStore.ensure()?.catch(() => undefined);
}

onMounted(refresh);
watch(() => modelStore.selectedModel?.provider.id, refresh);
useIntervalFn(refresh, 60_000);
</script>
