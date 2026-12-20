<template>
	<SettingsPage :title="t('add_provider')" :description="!configuring ? t('setup.choose_description') : chosenName">
		<template #leading>
			<ShadButton variant="ghost" size="icon" class="shrink-0" :aria-label="t('setup.back')" data-testid="provider-setup-back" @click="router.push('/settings/providers')">
				<ArrowLeft class="h-4 w-4" />
			</ShadButton>
		</template>

		<div v-if="!configuring" class="space-y-6">
			<div class="relative w-full sm:w-96">
				<Search class="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
				<ShadInput v-model="search" type="search" class="pl-9" :placeholder="t('setup.choose_search')" :aria-label="t('setup.choose_search')" />
			</div>
			<section v-for="group in groups" v-show="group.items.length" :key="group.key">
				<h3 class="text-sm font-semibold">{{ t(`setup.group_${group.key}`) }}</h3>
				<p class="mb-2.5 text-xs text-muted-foreground">{{ t(`setup.group_${group.key}_description`) }}</p>
				<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
					<button
						v-for="item in group.items"
						:key="item.key"
						type="button"
						class="flex items-start gap-3 rounded-lg border border-border bg-card p-3 text-left transition-colors hover:border-primary/60 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						:class="item.added ? 'opacity-60' : ''"
						:data-testid="`provider-add-${item.key}`"
						@click="item.pick()"
					>
						<div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted/60">
							<Server v-if="item.key === 'custom'" class="h-[18px] w-[18px]" />
							<ModelIcon v-else :provider="item.icon" size="h-[18px] w-[18px]" />
						</div>
						<div class="min-w-0 flex-1">
							<p class="flex items-center gap-2 text-sm font-medium">
								{{ item.name }}
								<ShadBadge v-if="item.added" variant="secondary">{{ t('setup.added') }}</ShadBadge>
								<ShadBadge v-if="item.preview" variant="outline">{{ t('cloud.preview') }}</ShadBadge>
							</p>
							<p class="mt-0.5 text-xs leading-snug text-muted-foreground">{{ item.description }}</p>
						</div>
					</button>
				</div>
			</section>
		</div>

		<div v-else class="space-y-5">
			<SettingsProvidersConnection :setup="setup" />

			<SettingsProvidersSection :title="t('setup.check_title')" :description="t('setup.check_description')">
				<template #actions>
					<ShadButton variant="outline" size="sm" :disabled="!setup.canTest || setup.testing" data-testid="provider-test" @click="setup.test()">
						<Loader2 v-if="setup.testing" class="h-4 w-4 animate-spin" />
						<PlugZap v-else class="h-4 w-4" />
						{{ t('test') }}
					</ShadButton>
				</template>
				<p v-if="setup.testResult" class="flex items-start gap-2 text-sm" :class="setup.testResult.success ? '' : 'text-destructive'" data-testid="provider-test-result">
					<CircleCheck v-if="setup.testResult.success" class="mt-0.5 h-4 w-4 shrink-0 text-success" />
					<CircleX v-else class="mt-0.5 h-4 w-4 shrink-0" />
					<span>{{ testMessage }}</span>
				</p>
			</SettingsProvidersSection>

			<ShadCollapsible v-model:open="advancedOpen" class="rounded-lg border border-border bg-card">
				<ShadCollapsibleTrigger
					class="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
					data-testid="provider-advanced-toggle"
				>
					<div class="min-w-0">
						<h3 class="text-sm font-semibold">{{ t('setup.advanced_title') }}</h3>
						<p class="mt-0.5 truncate text-xs text-muted-foreground">{{ advancedSummary }}</p>
					</div>
					<ChevronRight class="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200" :class="advancedOpen ? 'rotate-90' : ''" />
				</ShadCollapsibleTrigger>
				<ShadCollapsibleContent class="space-y-5 border-t border-border px-5 py-5" data-testid="provider-advanced-content">
					<SettingsProvidersEndpoints :setup="setup" />
					<SettingsProvidersModels :setup="setup" />
					<SettingsProvidersCosts :setup="setup" />
				</ShadCollapsibleContent>
			</ShadCollapsible>

			<div class="flex items-center justify-between gap-4 rounded-lg border border-border bg-card px-5 py-4">
				<div class="space-y-0.5">
					<ShadLabel for="provider-enabled" class="text-sm font-semibold">{{ t('enabled') }}</ShadLabel>
					<p class="text-xs text-muted-foreground">{{ t('enabled_hint') }}</p>
				</div>
				<ShadSwitch id="provider-enabled" v-model="setup.form.isEnabled" data-testid="provider-enabled" />
			</div>

			<div class="flex items-center justify-between border-t border-border pt-4">
				<ShadButton variant="outline" data-testid="provider-back" @click="configuring = false">
					<ArrowLeft class="h-4 w-4" />
					{{ t('setup.back') }}
				</ShadButton>
				<ShadButton :disabled="saving" data-testid="provider-save" @click="save">
					<Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
					{{ t('setup.save') }}
				</ShadButton>
			</div>
		</div>
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.providers', titleFallback: 'New Provider'});

import {ArrowLeft, ChevronRight, CircleCheck, CircleX, Loader2, PlugZap, Search, Server} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import type {ProviderResponse} from '~/types/generated/ProviderResponse';
import {CLOUD_TEMPLATES, type CloudTemplate} from '~/utils/cloudProviders';
import {HOSTED_TEMPLATES, hostedTemplateOf, type HostedTemplate} from '~/utils/providerTemplates';

const ADVANCED_PROBLEMS = new Set(['settings.providers.models_invalid', 'settings.providers.reported_cost_invalid']);

const store = useMainStore();
const router = useRouter();
const t = (key: string, params?: Record<string, string | number>) => store.getTranslation(`settings.providers.${key}`, params);
const setup = useProviderSetup();

const configuring = ref(false);
const advancedOpen = ref(false);
const search = ref('');
const saving = ref(false);
const configured = ref<ProviderResponse[]>([]);
const chosenName = ref('');

watch(
	() => setup.form.fixedModels,
	fixed => {
		if (configuring.value && fixed) advancedOpen.value = true;
	},
);

interface Choice {
	key: string;
	name: string;
	icon: string;
	description: string;
	added?: boolean;
	preview?: boolean;
	pick: () => void;
}

const hostedChoice = (template: HostedTemplate): Choice => {
	const saved = configured.value.find(provider => hostedTemplateOf(provider) === template);
	return {
		key: template.icon,
		name: template.name,
		icon: template.icon,
		description: t(`${template.icon}_description`),
		added: Boolean(saved),
		pick: () => (saved && !template.regions ? router.push(`/settings/providers/${saved.id}`) : begin(template.name, () => setup.startHosted(template))),
	};
};

const cloudChoice = (template: CloudTemplate): Choice => ({
	key: template.key,
	name: t(`cloud.${template.key}`),
	icon: template.icon,
	description: t(`cloud.${template.key}_short`),
	preview: template.preview,
	pick: () => begin(t(`cloud.${template.key}`), () => setup.startCustom(template)),
});

const groups = computed(() => {
	const query = search.value.trim().toLowerCase();
	const matches = (choice: Choice) => !query || `${choice.name} ${choice.description}`.toLowerCase().includes(query);
	return [
		{key: 'hosted', items: HOSTED_TEMPLATES.map(hostedChoice).filter(matches)},
		{key: 'cloud', items: CLOUD_TEMPLATES.map(cloudChoice).filter(matches)},
		{
			key: 'custom',
			items: [{key: 'custom', name: t('setup.custom'), icon: '', description: t('setup.custom_description'), pick: () => begin(t('setup.custom'), () => setup.startCustom())}].filter(matches),
		},
	];
});

function begin(name: string, start: () => void) {
	start();
	chosenName.value = name;
	advancedOpen.value = setup.form.fixedModels;
	configuring.value = true;
}

const testMessage = computed(() => {
	const result = setup.testResult;
	if (!result) return '';
	if (!result.success) return result.message || t('test_failed');
	return result.endpoint_checked ? t('test_success', {count: result.models_found}) : t('test_fixed', {count: result.models_found});
});

const advancedSummary = computed(() => {
	const modelsLabel = setup.form.fixedModels
		? t('setup.advanced_fixed_count', {count: setup.form.models.filter(m => m.id.trim()).length || setup.form.models.length})
		: t('setup.models_discover');
	const costUnit = setup.form.reportedUnit;
	const costLabel = t(`reported_cost_${costUnit}`) + (costUnit === 'currency' ? ` (${setup.form.reportedCurrency})` : '');
	return `${t('setup.step_endpoints')} · ${t('setup.step_models')} (${modelsLabel}) · ${t('setup.step_costs')} (${costLabel})`;
});

async function save() {
	const problem = setup.problem();
	if (problem) {
		if (ADVANCED_PROBLEMS.has(problem)) advancedOpen.value = true;
		store.toast(store.getTranslation(problem), {type: 'error'});
		return;
	}
	saving.value = true;
	try {
		const saved = await setup.save();
		toastProviderSave(store, saved);
		await router.replace(`/settings/providers/${saved.id}`);
	} catch (e: any) {
		store.toast(t('save_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		saving.value = false;
	}
}

onMounted(async () => {
	setup.loadRates();
	try {
		configured.value = ((await adminProviders()) as ProviderResponse[]) ?? [];
	} catch (e) {
		console.error('Failed to load providers:', e);
	}
});
</script>
