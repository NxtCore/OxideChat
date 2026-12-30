<template>
	<SettingsPage :title="t('title')" :description="t('description')">
		<template #actions>
			<ShadButton variant="outline" size="sm" :disabled="busy" @click="load">
				<RefreshCw class="size-4" :class="{'animate-spin': loading}" />
				{{ t('refresh') }}
			</ShadButton>
			<ShadButton v-if="canEdit && tab === 'timeline'" size="sm" data-testid="notice-create" @click="editor = null">
				<Plus class="size-4" />{{ t('create') }}
			</ShadButton>
		</template>

		<ShadTabs v-model="tab" class="mb-5">
			<ShadTabsList>
				<ShadTabsTrigger value="timeline" data-testid="notices-timeline">{{ t('timeline') }}</ShadTabsTrigger>
				<ShadTabsTrigger value="providers" data-testid="notices-providers">{{ t('providers') }}</ShadTabsTrigger>
			</ShadTabsList>
		</ShadTabs>

		<div v-if="tab === 'timeline'" class="mb-4 flex flex-wrap gap-2">
			<ShadSelect v-for="(choices, key) in options" :key="key" v-model="filters[key]">
				<ShadSelectTrigger :aria-label="t(key)" :data-testid="`notices-filter-${key}`" class="w-full sm:w-48"><ShadSelectValue /></ShadSelectTrigger>
				<ShadSelectContent>
					<ShadSelectItem value="all">{{ t(`all_${key}`) }}</ShadSelectItem>
					<ShadSelectItem v-for="value in choices" :key="value" :value="value">{{ t(value) }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
			<ShadButton v-if="filtered" size="sm" variant="ghost" @click="reset">{{ t('reset') }}</ShadButton>
		</div>
		<p v-else class="mb-4 max-w-prose text-sm text-muted-foreground">{{ t('provider_hint') }}</p>

		<p v-if="failed" role="alert" class="py-6 text-sm text-destructive">{{ t('load_error') }}</p>
		<p v-else-if="loading" role="status" class="py-6 text-sm text-muted-foreground">{{ t('loading') }}</p>
		<template v-else-if="tab === 'timeline'">
			<div v-if="!items.length" class="rounded-lg border border-dashed py-12 text-center" data-testid="notices-empty">
				<Bell class="mx-auto mb-3 size-5 text-muted-foreground" />
				<p class="text-sm font-medium">{{ t(filtered ? 'no_match' : 'empty') }}</p>
				<p v-if="!filtered" class="mt-1 text-sm text-muted-foreground">{{ t('empty_hint') }}</p>
			</div>
			<div v-else class="divide-y rounded-lg border text-sm">
				<div class="hidden gap-4 px-4 py-2.5 text-xs font-medium text-muted-foreground lg:grid lg:grid-cols-[minmax(0,1fr)_9rem_7rem_8rem_10rem]">
					<span v-for="column in ['notice', 'source', 'level', 'state']" :key="column">{{ t(column) }}</span>
				</div>
				<div v-for="row in items" :key="row.notice.id" data-testid="admin-notice" class="flex flex-wrap items-center gap-x-4 gap-y-2 p-4 lg:grid lg:grid-cols-[minmax(0,1fr)_9rem_7rem_8rem_10rem]">
					<div class="w-full min-w-0 space-y-1 wrap-anywhere">
						<p class="font-medium">{{ row.notice.title }}</p>
						<p v-if="row.notice.body" class="whitespace-pre-line text-muted-foreground">{{ row.notice.body }}</p>
						<div class="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
							<time v-if="row.notice.starts_at" :datetime="row.notice.starts_at">{{ t('starts') }} {{ formatDateTime(row.notice.starts_at) }}</time>
							<time v-if="row.notice.ends_at" :datetime="row.notice.ends_at">{{ t('ends') }} {{ formatDateTime(row.notice.ends_at) }}</time>
							<time v-if="!row.notice.starts_at && !row.notice.ends_at" :datetime="row.notice.updated_at">{{ formatDateTime(row.notice.updated_at) }}</time>
							<a v-if="row.notice.link" :href="row.notice.link" class="inline-flex items-center gap-1 hover:underline" target="_blank" rel="noopener noreferrer">
								{{ store.getTranslation('notices.details') }}<ExternalLink class="size-3" />
							</a>
						</div>
					</div>
					<div class="min-w-0 wrap-anywhere">
						{{ t(row.source) }}
						<span v-if="row.provider_name" class="block text-xs text-muted-foreground">{{ row.provider_name }}</span>
					</div>
					<span class="inline-flex items-center gap-1.5" :class="levelClass[row.notice.level]">
						<component :is="levelIcon[row.notice.level]" class="size-4" />{{ t(row.notice.level) }}
					</span>
					<span :class="row.state === 'active' ? 'font-medium' : 'text-muted-foreground'">{{ t(row.provider_muted && row.state === 'muted' ? 'provider_muted' : row.state) }}</span>
					<div v-if="canEdit && row.source === 'manual'" class="ml-auto flex gap-1">
						<ShadButton size="sm" variant="outline" data-testid="notice-edit" :disabled="busy" @click="editor = row">
							<Pencil class="size-4" />{{ t('edit') }}
						</ShadButton>
						<ShadButton size="icon" variant="ghost" class="size-8 hover:text-destructive" data-testid="notice-delete" :disabled="busy" :aria-label="t('delete')" @click="removing = row">
							<Trash2 class="size-4" />
						</ShadButton>
					</div>
					<div v-else-if="canEdit && !row.resolved_at" class="ml-auto">
						<ShadButton size="sm" variant="outline" :disabled="busy || row.provider_muted" data-testid="notice-mute" @click="mute(row.notice.id, !row.muted)">
							<component :is="row.muted ? Bell : BellOff" class="size-4" />
							{{ t(row.muted ? 'unmute' : 'mute') }}
						</ShadButton>
					</div>
				</div>
			</div>
			<div v-if="page > 1 || hasMore" class="mt-4 flex justify-end gap-2">
				<ShadButton size="sm" variant="outline" :disabled="busy || page === 1" @click="page--">{{ t('previous') }}</ShadButton>
				<ShadButton size="sm" variant="outline" :disabled="busy || !hasMore" @click="page++">{{ t('next') }}</ShadButton>
			</div>
		</template>

		<div v-else-if="providers.length" class="divide-y rounded-lg border text-sm">
			<div class="hidden grid-cols-[1fr_1fr_1fr_10rem] gap-4 px-4 py-2.5 text-xs font-medium text-muted-foreground lg:grid">
				<span v-for="column in ['provider', 'state', 'checked', 'automatic']" :key="column">{{ t(column) }}</span>
			</div>
			<div v-for="provider in providers" :key="provider.id" data-testid="notice-provider" class="grid grid-cols-[1fr_auto] items-center gap-3 p-4 lg:grid-cols-[1fr_1fr_1fr_10rem] lg:gap-4">
				<a v-if="provider.page_url" :href="provider.page_url" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 font-medium wrap-anywhere hover:underline">
					{{ provider.name }}<ExternalLink class="size-3.5 shrink-0 text-muted-foreground" />
				</a>
				<span v-else class="font-medium wrap-anywhere">{{ provider.name }}</span>
				<span class="inline-flex items-center gap-2">
					<span class="size-2 shrink-0 rounded-full" :class="statusColor(provider.status)" />{{ t(provider.status) }}
				</span>
				<span class="text-xs text-muted-foreground tabular-nums">
					<span class="block lg:hidden">{{ t('checked') }}</span>
					{{ provider.checked_at ? formatDateTime(provider.checked_at) : '–' }}
				</span>
				<div v-if="provider.page_url" class="flex justify-end gap-2 lg:justify-start">
					<ShadSwitch v-if="canEdit" :aria-label="`${t('automatic')} · ${provider.name}`" :model-value="!provider.muted" :disabled="busy" @update:model-value="mute(provider.id, !provider.muted, true)" />
					{{ t(provider.muted ? 'off' : 'on') }}
				</div>
			</div>
		</div>
		<p v-else class="text-sm text-muted-foreground">{{ t('no_providers') }}</p>
		<SettingsNoticeEditor v-if="editor !== undefined" :row="editor" @close="editor = undefined" @saved="saved" />
		<ShadDialog :open="!!removing" @update:open="open => !open && !saving && (removing = undefined)">
			<ShadDialogContent>
				<ShadDialogHeader>
					<ShadDialogTitle>{{ t('delete_notice') }}</ShadDialogTitle>
					<ShadDialogDescription class="wrap-anywhere">{{ removing?.notice.title }}</ShadDialogDescription>
				</ShadDialogHeader>
				<ShadDialogFooter>
					<ShadButton variant="outline" :disabled="saving" @click="removing = undefined">{{ t('cancel') }}</ShadButton>
					<ShadButton variant="destructive" data-testid="notice-confirm-delete" :disabled="saving" @click="remove">{{ t('delete') }}</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.notices', titleFallback: 'Notices'});

import {Bell, BellOff, ExternalLink, Info, OctagonAlert, Pencil, Plus, RefreshCw, Trash2, TriangleAlert} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import type {AdminNotice} from '~/types/generated/AdminNotice';
import type {NoticeProvider} from '~/types/generated/NoticeProvider';
import type {Page} from '~/types/generated/Page';
import {ADMIN_NOTICES_EDIT, ADMIN_NOTICES_VIEW} from '~/types/generated/permissions';

const store = useMainStore();
const {$customFetch} = useNuxtApp();
const t = (key: string) => store.getTranslation(`notices.admin.${key}`);
const canView = computed(() => store.hasPermission(ADMIN_NOTICES_VIEW));
const canEdit = computed(() => store.hasPermission(ADMIN_NOTICES_EDIT));
const tab = ref('timeline');
const options = {source: ['provider_status', 'manual'], level: ['info', 'warning', 'critical'], state: ['active', 'scheduled', 'expired', 'muted', 'resolved', 'stale', 'disabled']};
const filters = reactive({source: 'all', level: 'all', state: 'all'});
const filtered = computed(() => Object.values(filters).some(value => value !== 'all'));
const levelIcon = {info: Info, warning: TriangleAlert, critical: OctagonAlert};
const levelClass = {info: 'text-muted-foreground', warning: 'text-foreground', critical: 'text-destructive'};
const page = ref(1);
const hasMore = ref(false);
const items = ref<AdminNotice[]>([]);
const providers = ref<NoticeProvider[]>([]);
const loading = ref(true);
const saving = ref(false);
const editor = ref<AdminNotice | null>();
const removing = ref<AdminNotice>();
const busy = computed(() => loading.value || saving.value);
const failed = ref(false);
let request = 0;

function statusColor(status: string) {
	if (status === 'operational') return 'bg-success';
	if (status === 'major_outage') return 'bg-destructive';
	if (['maintenance', 'degraded', 'partial_outage', 'stale'].includes(status)) return 'bg-warning';
	return 'bg-muted-foreground';
}

function reset() {
	Object.assign(filters, {source: 'all', level: 'all', state: 'all'});
}

async function load() {
	if (!canView.value) return;
	const id = ++request;
	loading.value = true;
	failed.value = false;
	try {
		if (tab.value === 'providers') {
			const result = await $customFetch<NoticeProvider[]>('/api/v1/admin/notices/providers');
			if (request === id) providers.value = result;
		} else {
			const query = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== 'all'));
			const result = await $customFetch<Page<AdminNotice>>('/api/v1/admin/notices', {query: {...query, page: page.value, size: 25}});
			if (request !== id) return;
			items.value = result.items;
			hasMore.value = result.has_more;
		}
	} catch {
		if (request === id) failed.value = true;
	} finally {
		if (request === id) loading.value = false;
	}
}

async function saved() {
	if (editor.value === null) {
		reset();
		page.value = 1;
	}
	editor.value = undefined;
	store.toast(t('saved'), {type: 'success'});
	await load();
}

async function remove() {
	if (!removing.value) return;
	saving.value = true;
	try {
		await $customFetch(`/api/v1/admin/notices/${removing.value.notice.id}`, {method: 'DELETE'});
		removing.value = undefined;
		if (items.value.length === 1 && page.value > 1) page.value--;
		else await load();
	} catch {
		store.toast(t('delete_error'), {type: 'error'});
	} finally {
		saving.value = false;
	}
}

async function mute(id: string, muted: boolean, provider = false) {
	saving.value = true;
	try {
		await $customFetch(`/api/v1/admin/notices/${provider ? 'providers/' : ''}${id}/mute`, {method: 'PUT', body: {muted}});
		store.toast(t('saved'), {type: 'success'});
		await load();
	} catch {
		store.toast(t('mute_error'), {type: 'error'});
	} finally {
		saving.value = false;
	}
}

watch(filters, () => { page.value = 1; });
onMounted(() => {
	watch([canView, tab, filters, page], load, {immediate: true});
});
</script>
