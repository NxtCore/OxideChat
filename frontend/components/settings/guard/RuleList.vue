<template>
	<div v-if="!guardStore.loaded" class="space-y-3" data-testid="guard-rules-loading">
		<ShadSkeleton v-for="n in 3" :key="n" class="h-28 w-full rounded-xl" />
	</div>

	<div v-else-if="guardStore.rules.length === 0" class="flex flex-col items-center rounded-xl border border-dashed border-border px-6 py-12 text-center" data-testid="guard-rules-empty">
		<ShieldAlert class="mb-4 h-10 w-10 text-primary" />
		<p class="font-medium text-foreground">{{ t('empty_title') }}</p>
		<p class="mt-1 max-w-md text-sm text-muted-foreground">{{ t('empty_description') }}</p>
		<ShadButton v-if="canEdit" class="mt-5" @click="router.push('/settings/guardrails/new')">
			<Plus class="h-4 w-4" />
			{{ t('create') }}
		</ShadButton>
	</div>

	<div v-else class="space-y-3">
		<div
			v-for="rule in guardStore.rules"
			:key="rule.id"
			data-testid="guard-rule-card"
			:data-rule-name="rule.name"
			class="flex overflow-hidden rounded-xl border border-border bg-card transition-colors hover:border-primary/40"
		>
			<div class="w-1.5 shrink-0" :class="!rule.enabled ? 'bg-muted' : rule.mode === 'enforce' ? 'bg-destructive' : 'bg-primary/50'" />
			<div class="flex min-w-0 flex-1 flex-wrap items-start gap-4 p-4">
				<NuxtLink :to="`/settings/guardrails/${rule.id}`" class="min-w-0 flex-1 basis-72">
					<div class="flex flex-wrap items-center gap-2">
						<span class="font-semibold text-foreground">{{ rule.name }}</span>
						<span
							class="rounded-full px-2 py-0.5 text-xs font-medium"
							:class="rule.mode === 'enforce' ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'"
							data-testid="guard-rule-mode"
						>
							{{ t(`mode.${rule.mode}`) }}
						</span>
						<span v-if="!rule.enabled" class="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{{ t('disabled') }}</span>
					</div>
					<p class="mt-1.5 text-sm text-muted-foreground" data-testid="guard-rule-sentence">
						<template v-for="(part, index) in sentence(rule)" :key="index">
							<span v-if="part.strong" class="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">{{ part.text }}</span>
							<template v-else>{{ part.text }}</template>
						</template>
					</p>
				</NuxtLink>
				<NuxtLink :to="`/settings/guardrails/${rule.id}?tab=events`" class="w-56 shrink-0 space-y-2" data-testid="guard-rule-stats">
					<div class="grid grid-cols-3 gap-2 text-center">
						<div>
							<p class="text-lg font-semibold text-foreground">{{ rule.stats.checks }}</p>
							<p class="text-xs text-muted-foreground">{{ t('stat.checks') }}</p>
						</div>
						<div>
							<p class="text-lg font-semibold" :class="rule.stats.matches > 0 ? 'text-destructive' : 'text-foreground'">{{ rule.stats.matches }}</p>
							<p class="text-xs text-muted-foreground">{{ t('stat.matches') }}</p>
						</div>
						<div>
							<p class="text-lg font-semibold text-foreground">{{ formatCost(rule.stats.cost) }}</p>
							<p class="text-xs text-muted-foreground">{{ t('stat.cost') }}</p>
						</div>
					</div>
					<div class="h-1.5 overflow-hidden rounded-full bg-muted">
						<div class="h-full rounded-full bg-destructive" :style="{width: `${rule.stats.checks ? (rule.stats.matches / rule.stats.checks) * 100 : 0}%`}" />
					</div>
					<p class="text-center text-xs text-muted-foreground">
						{{ t('stat.period') }}
						<span v-if="rule.stats.errors > 0" class="text-destructive">· {{ store.getTranslation('guard.settings.stats_errors', {errors: String(rule.stats.errors)}) }}</span>
					</p>
				</NuxtLink>
				<ShadSwitch
					v-if="canEdit"
					data-testid="guard-rule-enabled"
					:model-value="rule.enabled"
					:aria-label="t('enabled')"
					@update:model-value="value => setEnabled(rule, Boolean(value))"
				/>
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
import {Plus, ShieldAlert} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useGuardStore} from '~/stores/guardStore';
import {ADMIN_GUARD_EDIT} from '~/types/generated/permissions';
import type {GuardRuleListItem} from '~/types/generated/GuardRuleListItem';

const store = useMainStore();
const guardStore = useGuardStore();
const router = useRouter();
const t = (key: string) => store.getTranslation(`guard.settings.${key}`);
const canEdit = computed(() => store.hasPermission(ADMIN_GUARD_EDIT));

onMounted(() => guardStore.ensureRules().catch(e => store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')})));

function targetsText(rule: GuardRuleListItem) {
	if (rule.targets.some(target => target.kind === 'everyone')) return store.getTranslation('assignments.everyone');
	if (rule.targets.length === 0) return t('sentence.nobody');
	return rule.targets.map(target => target.label).join(', ');
}

function sentence(rule: GuardRuleListItem) {
	const template = store.getTranslation(`guard.settings.sentence.${guardActionOf(rule)}`);
	const args: Record<string, string> = {
		policy: guardPolicySummary(rule),
		targets: targetsText(rule),
		sources: rule.applies_to.map(source => t(`sentence.source.${source}`)).join(t('sentence.and')),
	};
	return template.split(/(\{\w+\})/).filter(Boolean).map(part => {
		const key = part.match(/^\{(\w+)\}$/)?.[1];
		return key && key in args ? {text: args[key], strong: true} : {text: part, strong: false};
	});
}

async function setEnabled(rule: GuardRuleListItem, enabled: boolean) {
	try {
		const saved = await guardStore.updateRule(rule.id, {...guardRuleToInput(rule), enabled});
		rule.enabled = enabled;
		rule.version = saved.version;
		store.toast(t(enabled ? 'enabled_toast' : 'disabled_toast'), {type: 'success'});
	} catch (e: any) {
		if (guardErrorReason(e) === 'conflict') {
			store.toast(store.getTranslation('guard.error.conflict'), {type: 'error'});
			guardStore.stale = true;
			guardStore.ensureRules().catch(() => {});
			return;
		}
		store.toast(t('save_error'), {type: 'error', description: errorMessage(e, '')});
	}
}
</script>
