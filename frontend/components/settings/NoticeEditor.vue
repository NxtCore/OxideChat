<template>
	<ShadDialog :open="true" @update:open="open => !open && !saving && emit('close')">
		<ShadDialogContent class="max-h-[92dvh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-xl">
			<ShadDialogHeader>
				<ShadDialogTitle>{{ t(row ? 'edit_notice' : 'create') }}</ShadDialogTitle>
				<ShadDialogDescription>{{ t('editor_hint') }}</ShadDialogDescription>
			</ShadDialogHeader>
			<form class="flex min-h-0 min-w-0 flex-col gap-4" @submit.prevent="save">
				<div class="-mx-1 space-y-4 overflow-y-auto p-1">
					<div class="grid gap-3 sm:grid-cols-[1fr_9rem]">
						<div class="space-y-1.5">
							<ShadLabel for="notice-title">{{ t('headline') }}</ShadLabel>
							<ShadInput id="notice-title" v-model="title" required maxlength="160" />
						</div>
						<div class="space-y-1.5">
							<ShadLabel for="notice-level">{{ t('level') }}</ShadLabel>
							<ShadSelect v-model="level">
								<ShadSelectTrigger id="notice-level" class="w-full"><ShadSelectValue /></ShadSelectTrigger>
								<ShadSelectContent>
									<ShadSelectItem v-for="value in ['info', 'warning', 'critical']" :key="value" :value="value">{{ t(value) }}</ShadSelectItem>
								</ShadSelectContent>
							</ShadSelect>
						</div>
					</div>
					<div class="flex items-center gap-2">
						<ShadSwitch id="notice-dismissible" :model-value="level !== 'critical' && dismissible" :disabled="level === 'critical'" @update:model-value="dismissible = $event" />
						<ShadLabel for="notice-dismissible">{{ t(level === 'critical' ? 'critical_hint' : 'dismissible') }}</ShadLabel>
					</div>
					<div class="space-y-1.5">
						<ShadLabel for="notice-body">{{ t('body') }}</ShadLabel>
						<SettingsMarkdownField id="notice-body" v-model="body" :maxlength="4000" />
					</div>
					<div class="space-y-1.5">
						<ShadLabel for="notice-link">{{ t('link') }}</ShadLabel>
						<ShadInput id="notice-link" v-model="link" type="url" pattern="https?://.+" maxlength="2048" placeholder="https://" />
					</div>
					<div>
						<div class="grid gap-3 sm:grid-cols-2">
							<div class="min-w-0 space-y-1.5">
								<ShadLabel for="notice-start">{{ t('starts') }}</ShadLabel>
								<ShadInput id="notice-start" v-model="start" type="datetime-local" />
							</div>
							<div class="min-w-0 space-y-1.5">
								<ShadLabel for="notice-end">{{ t('ends') }}</ShadLabel>
								<ShadInput id="notice-end" v-model="end" type="datetime-local" />
							</div>
						</div>
						<p class="mt-1 text-xs text-muted-foreground">{{ t('time_hint') }} · {{ timezone }}</p>
						<p v-if="invalidTime" role="alert" class="text-sm text-destructive">{{ t('bad_time') }}</p>
					</div>
					<SettingsAssignmentPicker
						v-if="options && ready"
						:model-value="targets"
						:options="options.targets"
						:kinds="options.kinds"
						:description="t('audience')"
						:disabled="saving"
						test-id="notice-targets"
						@update:model-value="changeTargets"
						@search="search"
					/>
					<p v-if="failed" role="alert" class="text-sm text-destructive">{{ t('load_error') }}</p>
					<p v-else-if="!ready || !options" role="status" class="text-sm text-muted-foreground">{{ t('loading') }}</p>
					<p v-else-if="!hasPeople" role="alert" class="text-sm text-destructive">{{ t('choose_people') }}</p>
					<p v-else-if="missingScope" role="alert" class="text-sm text-destructive">{{ t('missing_scope') }}</p>
				</div>
				<ShadDialogFooter class="shrink-0">
					<ShadButton type="button" variant="outline" :disabled="saving" @click="emit('close')">{{ t('cancel') }}</ShadButton>
					<ShadButton type="submit" data-testid="notice-save" :disabled="saving || !title.trim() || invalidTime || !ready || !options || !hasPeople || missingScope">{{ t(row ? 'save' : 'create') }}</ShadButton>
				</ShadDialogFooter>
			</form>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {useDebounceFn} from '@vueuse/core';
import {useMainStore} from '~/stores';
import type {AssignmentsResponse, AssignmentTarget} from '~/types/assignments';
import type {AdminNotice} from '~/types/generated/AdminNotice';
import type {ManualNoticeInput} from '~/types/generated/ManualNoticeInput';

const props = defineProps<{row: AdminNotice | null}>();
const emit = defineEmits<{close: []; saved: []}>();
const store = useMainStore();
const {$customFetch} = useNuxtApp();
const t = (key: string) => store.getTranslation(`notices.admin.${key}`);
const {data, targets, stage, load} = useAssignments({standalone: true});
const options = ref<AssignmentsResponse>();
const notice = props.row?.notice;
const title = ref(notice?.title ?? '');
const body = ref(notice?.body ?? '');
const link = ref(notice?.link ?? '');
const level = ref(notice?.level ?? 'info');
const dismissible = ref(notice?.dismissible ?? true);
const start = ref(localTime(notice?.starts_at));
const end = ref(localTime(notice?.ends_at));
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const invalidTime = computed(() => !!start.value && !!end.value && Date.parse(start.value) >= Date.parse(end.value));
const saving = ref(false);
const failed = ref(false);
const ready = computed(() => !notice || !!data.value);
const hasPeople = computed(() => targets.value.some(({kind}) => ['everyone', 'user', 'team'].includes(kind)));
const scoped = (target: AssignmentTarget) => ['model', 'preset', 'provider'].includes(target.kind);
const missingScope = computed(() => props.row?.model_scoped && !data.value?.targets.some(scoped) && !targets.value.some(scoped));
const base = '/api/v1/admin/notices';
let request = 0;

function localTime(value?: string | null) {
	if (!value) return '';
	const date = new Date(value);
	return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function changeTargets(next: AssignmentTarget[]) {
	const hasEveryone = next.some(target => target.kind === 'everyone');
	const hasSpecificPeople = next.some(target => target.kind === 'team' || target.kind === 'user');
	if (!hasEveryone || !hasSpecificPeople) return stage(next);
	const wasEveryone = targets.value.some(target => target.kind === 'everyone');
	stage(next.filter(target => scoped(target) || (target.kind === 'everyone') !== wasEveryone));
}

async function fetchOptions(q = '') {
	const id = ++request;
	try {
		const response = await $customFetch<AssignmentsResponse>(base + '/options', {query: {q}});
		if (id !== request) return;
		options.value = response;
		failed.value = false;
	} catch {
		if (id === request) failed.value = true;
	}
}

const search = useDebounceFn(fetchOptions, 200);
onMounted(async () => {
	await Promise.all([fetchOptions(), notice && load(`${base}/${notice.id}/assignments`)]);
	if (!notice) stage(options.value?.targets.filter(target => target.kind === 'everyone') ?? []);
	else if (!data.value) failed.value = true;
});

async function save() {
	if (saving.value || !ready.value || !hasPeople.value || missingScope.value || invalidTime.value || !title.value.trim()) return;
	const input: ManualNoticeInput = {
		title: title.value,
		body: body.value || null,
		link: link.value || null,
		level: level.value,
		dismissible: level.value !== 'critical' && dismissible.value,
		starts_at: start.value ? new Date(start.value).toISOString() : null,
		ends_at: end.value ? new Date(end.value).toISOString() : null,
		assignments: {targets: targets.value.map(({kind, id}) => ({kind, ...(id ? {id} : {})}))},
	};
	saving.value = true;
	try {
		await $customFetch(notice ? `${base}/${notice.id}` : base, {method: notice ? 'PUT' : 'POST', body: input});
		emit('saved');
	} catch {
		store.toast(t('save_error'), {type: 'error'});
	} finally {
		saving.value = false;
	}
}
</script>
