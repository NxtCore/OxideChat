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
							<div v-for="field in [start, end]" :key="field.id" class="min-w-0 space-y-1.5">
								<ShadLabel :for="field.id">{{ t(field.label) }}</ShadLabel>
								<ShadInput :id="field.id" v-model="field.local" type="datetime-local" step="1" />
								<ShadSelect v-if="field.choices.length > 1" v-model="field.offset">
									<ShadSelectTrigger :aria-label="t('offset', {field: t(field.label)})" :data-testid="field.id + '-offset'">
										<ShadSelectValue />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<ShadSelectItem v-for="choice in field.choices" :key="choice.offset" :value="choice.offset">{{ choice.offset }}</ShadSelectItem>
									</ShadSelectContent>
								</ShadSelect>
							</div>
						</div>
						<p class="mt-1 text-xs text-muted-foreground">{{ t('time_hint') }} · {{ timezone }}</p>
						<p v-if="invalidTime" role="alert" class="text-sm text-destructive">{{ t(invalidTime) }}</p>
					</div>
					<SettingsAssignmentPicker
						v-if="ready"
						:model-value="targets"
						context="notices"
						:description="t('audience')"
						:disabled="saving"
						test-id="notice-targets"
						@update:model-value="changeTargets"
					/>
					<p v-if="failed" role="alert" class="text-sm text-destructive">{{ t('load_error') }}</p>
					<p v-else-if="!ready" role="status" class="text-sm text-muted-foreground">{{ t('loading') }}</p>
					<p v-else-if="!hasPeople" role="alert" class="text-sm text-destructive">{{ t('choose_people') }}</p>
					<p v-else-if="missingScope" role="alert" class="text-sm text-destructive">{{ t('missing_scope') }}</p>
				</div>
				<ShadDialogFooter class="shrink-0">
					<ShadButton type="button" variant="outline" :disabled="saving" @click="emit('close')">{{ t('cancel') }}</ShadButton>
					<ShadButton type="submit" data-testid="notice-save" :disabled="saving || !title.trim() || !!invalidTime || !ready || !hasPeople || missingScope">{{ t(row ? 'save' : 'create') }}</ShadButton>
				</ShadDialogFooter>
			</form>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {useMainStore} from '~/stores';
import type {AssignmentTarget} from '~/types/assignments';
import type {AdminNotice} from '~/types/generated/AdminNotice';
import type {ManualNoticeInput} from '~/types/generated/ManualNoticeInput';

const props = defineProps<{row: AdminNotice | null}>();
const emit = defineEmits<{close: []; saved: []}>();
const store = useMainStore();
const {$customFetch} = useNuxtApp();
const t = (key: string, args?: Record<string, string>) => store.getTranslation(`notices.admin.${key}`, args);
const {data, targets, stage, load} = useAssignments({standalone: true});
const everyone: AssignmentTarget = {kind: 'everyone', label: '', id: null, inherited: false, owner: false, role: null};
const notice = props.row?.notice;
const title = ref(notice?.title ?? '');
const body = ref(notice?.body ?? '');
const link = ref(notice?.link ?? '');
const level = ref(notice?.level ?? 'info');
const dismissible = ref(notice?.dismissible ?? true);
const start = scheduleField('notice-start', 'starts', notice?.starts_at);
const end = scheduleField('notice-end', 'ends', notice?.ends_at);
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const invalidTime = computed(() => {
	if ((start.local && !start.instant) || (end.local && !end.instant)) return 'nonexistent_time';
	if (start.instant && end.instant && Date.parse(start.instant) >= Date.parse(end.instant)) return 'bad_time';
	return null;
});
const saving = ref(false);
const failed = ref(false);
const ready = computed(() => !notice || !!data.value);
const hasPeople = computed(() => targets.value.some(({kind}) => ['everyone', 'user', 'team'].includes(kind)));
const scoped = (target: AssignmentTarget) => ['model', 'preset', 'provider'].includes(target.kind);
const missingScope = computed(() => props.row?.model_scoped && !data.value?.targets.some(scoped) && !targets.value.some(scoped));
const base = '/api/v1/admin/notices';

function localTime(date: Date) {
	return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace(/:00$/, '');
}

function utcOffset(date: Date) {
	const minutes = -date.getTimezoneOffset();
	const digits = (value: number) => String(value).padStart(2, '0');
	return `UTC${minutes < 0 ? '-' : '+'}${digits(Math.floor(Math.abs(minutes) / 60))}:${digits(Math.abs(minutes) % 60)}`;
}

function scheduleField(id: string, label: string, original?: string | null) {
	const initial = original ? localTime(new Date(original)) : '';
	const initialOffset = original ? utcOffset(new Date(original)) : '';
	const local = ref(initial);
	const offset = ref(initialOffset);
	const choices = computed(() => {
		const first = new Date(local.value);
		if (!Number.isFinite(first.getTime()) || localTime(first) !== local.value) return [];
		const tomorrow = new Date(first.getTime() + 86400000);
		const shift = tomorrow.getTimezoneOffset() - first.getTimezoneOffset();
		const later = new Date(first.getTime() + shift * 60000);
		const times = shift > 0 && localTime(later) === local.value ? [first, later] : [first];
		return times.map(date => ({offset: utcOffset(date), instant: date.toISOString()}));
	});
	watch(choices, options => {
		offset.value = local.value === initial ? initialOffset : options[0]?.offset ?? '';
	});
	const instant = computed(() => {
		if (original && local.value === initial && offset.value === initialOffset) return original;
		return choices.value.find(choice => choice.offset === offset.value)?.instant ?? choices.value[0]?.instant ?? null;
	});
	return reactive({id, label, local, offset, choices, instant});
}

function changeTargets(next: AssignmentTarget[]) {
	const hasEveryone = next.some(target => target.kind === 'everyone');
	const hasSpecificPeople = next.some(target => target.kind === 'team' || target.kind === 'user');
	if (!hasEveryone || !hasSpecificPeople) return stage(next);
	const wasEveryone = targets.value.some(target => target.kind === 'everyone');
	stage(next.filter(target => scoped(target) || (target.kind === 'everyone') !== wasEveryone));
}

if (!notice) stage([everyone]);
onMounted(async () => {
	if (notice) {
		await load(`${base}/${notice.id}/assignments`);
		failed.value = !data.value;
	}
});

async function save() {
	if (saving.value || !ready.value || !hasPeople.value || missingScope.value || invalidTime.value || !title.value.trim()) return;
	const input: ManualNoticeInput = {
		title: title.value,
		body: body.value || null,
		link: link.value || null,
		level: level.value,
		dismissible: level.value !== 'critical' && dismissible.value,
		starts_at: start.instant,
		ends_at: end.instant,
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
