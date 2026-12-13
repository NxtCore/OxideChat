<template>
	<div v-if="visible.length" class="mb-2 space-y-1.5">
		<div
			v-for="(notice, index) in shown"
			:key="notice.id"
			:data-testid="notice.testid ?? 'composer-notice'"
			:data-level="notice.level"
			role="status"
			class="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"
			:class="LEVEL_CLASS[notice.level]"
		>
			<component :is="LEVEL_ICON[notice.level]" class="h-3.5 w-3.5 shrink-0" />
			<span class="min-w-0 flex-1 truncate" :title="notice.body ? `${notice.title}: ${notice.body}` : notice.title">
				{{ notice.title }}<template v-if="notice.body">: {{ notice.body }}</template>
			</span>
			<a v-if="notice.link" :href="notice.link" target="_blank" rel="noopener noreferrer" class="inline-flex shrink-0 items-center gap-1 font-medium underline-offset-2 hover:underline">
				{{ store.getTranslation('notices.details') }}
				<ExternalLink class="h-3 w-3" />
			</a>
			<button v-if="index === 0 && visible.length > 1" data-testid="composer-notices-toggle" class="shrink-0 rounded px-1 font-medium hover:bg-accent" @click="expanded = !expanded">
				{{ expanded ? store.getTranslation('notices.less') : store.getTranslation('notices.more', {count: visible.length - 1}) }}
			</button>
			<button v-if="notice.dismissible" class="rounded p-0.5 hover:bg-accent" :aria-label="store.getTranslation('notices.dismiss')" @click="dismiss(notice)">
				<X class="h-3.5 w-3.5" />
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

export type ComposerNotice = Omit<Notice, 'updated_at'> & {updated_at?: string; testid?: string; onDismiss?: () => void};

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

const visible = computed<ComposerNotice[]>(() => {
	const model = modelStore.selectedModel;
	const blind = isArena(model?.preset);
	const server = noticeStore.notices.filter(notice => !noticeStore.isDismissed(notice) && (!notice.provider_id || (!blind && notice.provider_id === model?.provider.id)));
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
