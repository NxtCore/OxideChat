<template>
	<div class="space-y-4" data-testid="guard-events">
		<div class="flex flex-wrap items-end gap-3">
			<div v-if="canViewRules" class="w-full space-y-1.5 sm:w-56">
				<ShadLabel>{{ t('filter_rule') }}</ShadLabel>
				<ShadSelect v-model="filters.rule_id">
					<ShadSelectTrigger class="w-full" data-testid="guard-events-rule"><ShadSelectValue /></ShadSelectTrigger>
					<ShadSelectContent>
						<ShadSelectItem value="any">{{ t('any') }}</ShadSelectItem>
						<ShadSelectItem v-for="rule in guardStore.rules" :key="rule.id" :value="rule.id">{{ rule.name }}</ShadSelectItem>
					</ShadSelectContent>
				</ShadSelect>
			</div>
			<div class="w-full space-y-1.5 sm:w-44">
				<ShadLabel>{{ t('filter_result') }}</ShadLabel>
				<ShadSelect v-model="filters.matched">
					<ShadSelectTrigger class="w-full" data-testid="guard-events-matched"><ShadSelectValue /></ShadSelectTrigger>
					<ShadSelectContent>
						<ShadSelectItem value="any">{{ t('any') }}</ShadSelectItem>
						<ShadSelectItem value="true">{{ t('matched') }}</ShadSelectItem>
						<ShadSelectItem value="false">{{ t('not_matched') }}</ShadSelectItem>
					</ShadSelectContent>
				</ShadSelect>
			</div>
			<div class="w-full space-y-1.5 sm:w-44">
				<ShadLabel>{{ t('filter_mode') }}</ShadLabel>
				<ShadSelect v-model="filters.mode">
					<ShadSelectTrigger class="w-full" data-testid="guard-events-mode"><ShadSelectValue /></ShadSelectTrigger>
					<ShadSelectContent>
						<ShadSelectItem value="any">{{ t('any') }}</ShadSelectItem>
						<ShadSelectItem v-for="mode in ['enforce', 'monitor']" :key="mode" :value="mode">{{ store.getTranslation(`guard.settings.mode.${mode}`) }}</ShadSelectItem>
					</ShadSelectContent>
				</ShadSelect>
			</div>
			<ShadButton variant="outline" size="icon" :aria-label="t('refresh')" data-testid="guard-events-refresh" @click="load(false)">
				<RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />
			</ShadButton>
		</div>

		<form v-if="settings && !ruleId" class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-card px-4 py-3" data-testid="guard-retention" @submit.prevent="saveRetention">
			<div class="min-w-0 flex-1 basis-60">
				<ShadLabel for="guard-retention-days">{{ t('retention') }}</ShadLabel>
				<p class="mt-0.5 text-xs text-muted-foreground">{{ t('retention_hint') }}</p>
			</div>
			<div class="flex items-center gap-2">
				<ShadInput id="guard-retention-days" v-model.number="retentionDays" type="number" min="7" max="3650" class="w-24" :disabled="!canEdit" data-testid="guard-retention-days" />
				<span class="text-sm text-muted-foreground">{{ t('retention_days') }}</span>
				<ShadButton v-if="canEdit" type="submit" variant="outline" :disabled="savingRetention || retentionDays === settings.retention_days" data-testid="guard-retention-save">{{ t('retention_save') }}</ShadButton>
			</div>
		</form>

		<p class="text-xs text-muted-foreground">{{ t('privacy_note') }}</p>

		<div v-if="loading && events.length === 0" class="space-y-2" data-testid="guard-events-loading">
			<ShadSkeleton v-for="n in 5" :key="n" class="h-12 w-full" />
		</div>

		<div v-else-if="events.length === 0" class="rounded-xl border border-dashed border-border px-6 py-12 text-center text-sm text-muted-foreground" data-testid="guard-events-empty">
			{{ t('empty') }}
		</div>

		<div v-else class="overflow-x-auto rounded-lg border border-border">
			<ShadTable>
				<ShadTableHeader>
					<ShadTableRow>
						<ShadTableHead v-for="column in COLUMNS" :key="column">{{ t(`column.${column}`) }}</ShadTableHead>
					</ShadTableRow>
				</ShadTableHeader>
				<ShadTableBody>
					<ShadTableRow v-for="event in events" :key="event.id" data-testid="guard-event-row" :data-matched="event.matched">
						<ShadTableCell class="whitespace-nowrap text-xs">{{ formatDateTime(event.created_at) }}</ShadTableCell>
						<ShadTableCell class="text-sm">
							<span>{{ event.rule_name ?? t('deleted_rule') }}</span>
							<span class="block text-xs text-muted-foreground">{{ store.getTranslation(`guard.settings.mode.${event.mode}`) }} · v{{ event.rule_version }}</span>
						</ShadTableCell>
						<ShadTableCell class="text-sm">{{ event.user_label ?? event.api_key_name ?? '–' }}<span v-if="event.team_name" class="block text-xs text-muted-foreground">{{ event.team_name }}</span></ShadTableCell>
						<ShadTableCell class="min-w-40">
							<SettingsGuardScoreBar v-if="event.score !== null" :score="event.score" :threshold="null" />
							<span v-else class="text-xs text-muted-foreground">–</span>
							<span v-if="event.label" class="mt-1 inline-block rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{{ event.label }}</span>
						</ShadTableCell>
						<ShadTableCell>
							<span class="rounded-full px-2 py-0.5 text-xs" :class="wouldAct(event) ? 'bg-muted text-muted-foreground' : (ACTION_CLASSES[event.action] ?? 'bg-muted text-muted-foreground')" data-testid="guard-event-action">{{ t(wouldAct(event) ? `action_would.${event.action}` : `action.${event.action}`) }}</span>
						</ShadTableCell>
						<ShadTableCell class="max-w-72 text-xs text-muted-foreground">
							<span v-if="event.error" class="text-destructive">{{ event.error }}</span>
							<span v-else>{{ event.reason ?? '–' }}</span>
						</ShadTableCell>
						<ShadTableCell class="whitespace-nowrap text-xs">{{ event.model_name ?? '–' }}</ShadTableCell>
						<ShadTableCell class="whitespace-nowrap text-xs">{{ event.latency_ms }} ms</ShadTableCell>
						<ShadTableCell class="whitespace-nowrap text-xs">{{ event.cost === null ? '–' : formatCost(event.cost) }}</ShadTableCell>
					</ShadTableRow>
				</ShadTableBody>
			</ShadTable>
		</div>

		<div v-if="hasMore" class="flex justify-center">
			<ShadButton variant="outline" :disabled="loading" data-testid="guard-events-more" @click="load(true)">{{ t('more') }}</ShadButton>
		</div>
	</div>
</template>

<script setup lang="ts">
import {RefreshCw} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useGuardStore} from '~/stores/guardStore';
import {ADMIN_GUARD_EDIT, ADMIN_GUARD_VIEW} from '~/types/generated/permissions';
import type {GuardSettings} from '~/types/generated/GuardSettings';
import type {GuardEvent} from '~/types/generated/GuardEvent';
import type {Page} from '~/types/generated/Page';

const COLUMNS = ['time', 'rule', 'subject', 'score', 'action', 'reason', 'model', 'latency', 'cost'] as const;
const ACTION_CLASSES: Record<string, string> = {block: 'bg-destructive/10 text-destructive', log_only: 'bg-primary/10 text-primary', reroute: 'bg-primary/10 text-primary'};

const props = defineProps<{ruleId?: string}>();

const store = useMainStore();
const guardStore = useGuardStore();
const t = (key: string) => store.getTranslation(`guard.settings.events.${key}`);
const canViewRules = computed(() => !props.ruleId && store.hasPermission(ADMIN_GUARD_VIEW));

const filters = reactive({rule_id: props.ruleId ?? 'any', matched: 'any', mode: 'any'});
const events = ref<GuardEvent[]>([]);
const hasMore = ref(false);
const loading = ref(false);
const canEdit = computed(() => store.hasPermission(ADMIN_GUARD_EDIT));
const settings = ref<GuardSettings | null>(null);
const retentionDays = ref(0);
const savingRetention = ref(false);

async function loadSettings() {
	settings.value = await useNuxtApp().$customFetch<GuardSettings>('/api/v1/admin/guard/settings');
	retentionDays.value = settings.value.retention_days;
}

async function saveRetention() {
	savingRetention.value = true;
	try {
		settings.value = await useNuxtApp().$customFetch<GuardSettings>('/api/v1/admin/guard/settings', {method: 'PUT', body: {retention_days: retentionDays.value}});
		retentionDays.value = settings.value.retention_days;
		store.toast(store.getTranslation('guard.settings.events.retention_saved', {days: String(settings.value.retention_days)}), {type: 'success'});
	} catch (e: any) {
		store.toast(t('retention_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		savingRetention.value = false;
	}
}

const wouldAct = (event: GuardEvent) => event.mode === 'monitor' && event.action !== 'none';

let requestCounter = 0;

async function load(more: boolean) {
	const request = ++requestCounter;
	loading.value = true;
	const last = more ? events.value.at(-1) : undefined;
	const query = {
		...Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== 'any')),
		...(last ? {before: last.created_at, before_id: last.id} : {}),
	};
	try {
		const page = await useNuxtApp().$customFetch<Page<GuardEvent>>('/api/v1/admin/guard/events', {query});
		if (request !== requestCounter) return;
		events.value = more ? [...events.value, ...page.items] : page.items;
		hasMore.value = page.has_more;
	} catch (e: any) {
		if (request === requestCounter) store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		if (request === requestCounter) loading.value = false;
	}
}

watch(filters, () => load(false));
onMounted(() => {
	if (canViewRules.value) guardStore.ensureRules().catch(() => {});
	load(false);
	if (!props.ruleId) loadSettings().catch(() => {});
});
</script>
