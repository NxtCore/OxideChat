<template>
	<SettingsPage :title="t('add_provider')" :description="step === 0 ? t('setup.choose_description') : chosenName">
		<template #leading>
			<ShadButton variant="ghost" size="icon" class="shrink-0" :aria-label="t('setup.back')" data-testid="provider-setup-back" @click="router.push('/settings/providers')">
				<ArrowLeft class="h-4 w-4" />
			</ShadButton>
		</template>

		<ol class="mb-6 flex flex-wrap items-center gap-2" data-testid="provider-steps">
			<template v-for="(name, index) in STEPS" :key="name">
				<li>
					<button
						type="button"
						class="flex items-center gap-2 rounded-md px-1 py-0.5 disabled:cursor-default"
						:disabled="index > reached || index === step"
						:aria-current="index === step ? 'step' : undefined"
						:data-testid="`provider-step-${name}`"
						@click="step = index"
					>
						<span
							class="flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold"
							:class="index < step ? 'bg-primary text-primary-foreground' : index === step ? 'border-2 border-primary text-foreground' : 'border border-border text-muted-foreground'"
						>
							<Check v-if="index < step" class="h-3.5 w-3.5" />
							<template v-else>{{ index + 1 }}</template>
						</span>
						<span class="text-sm" :class="index === step ? 'font-medium text-foreground' : 'text-muted-foreground'">{{ t(`setup.step_${name}`) }}</span>
					</button>
				</li>
				<li v-if="index < STEPS.length - 1" class="hidden h-px w-6 bg-border sm:block" aria-hidden="true" />
			</template>
		</ol>

		<div v-if="step === 0" class="space-y-6">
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
			<SettingsProvidersConnection v-if="STEPS[step] === 'connect'" :setup="setup" />
			<SettingsProvidersEndpoints v-else-if="STEPS[step] === 'endpoints'" :setup="setup" />
			<SettingsProvidersModels v-else-if="STEPS[step] === 'models'" :setup="setup" />
			<SettingsProvidersCosts v-else-if="STEPS[step] === 'costs'" :setup="setup" />
			<template v-else>
				<SettingsProvidersSection :title="t('setup.review_title')" :description="t('setup.review_description')">
					<dl class="-mx-5 divide-y divide-border border-y border-border">
						<div v-for="row in summary" :key="row.step" class="flex items-start gap-4 px-5 py-3">
							<dt class="w-40 shrink-0 text-sm text-muted-foreground">{{ row.label }}</dt>
							<dd class="min-w-0 flex-1 break-words text-sm">{{ row.value }}</dd>
							<button type="button" class="shrink-0 text-xs text-primary hover:underline" @click="step = STEPS.indexOf(row.step)">{{ t('setup.change') }}</button>
						</div>
					</dl>
					<div class="flex items-center justify-between gap-3">
						<div class="space-y-0.5">
							<ShadLabel for="provider-enabled">{{ t('enabled') }}</ShadLabel>
							<p class="text-xs text-muted-foreground">{{ t('enabled_hint') }}</p>
						</div>
						<ShadSwitch id="provider-enabled" v-model="setup.form.isEnabled" data-testid="provider-enabled" />
					</div>
				</SettingsProvidersSection>
			</template>

			<SettingsProvidersSection v-if="STEPS[step] === 'connect' || STEPS[step] === 'review'" :title="t('setup.check_title')" :description="t('setup.check_description')">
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

			<div class="flex items-center justify-between border-t border-border pt-4">
				<ShadButton variant="outline" @click="step -= 1">
					<ArrowLeft class="h-4 w-4" />
					{{ t('setup.back') }}
				</ShadButton>
				<ShadButton v-if="STEPS[step] !== 'review'" data-testid="provider-next" @click="next">
					{{ t(`setup.continue_${STEPS[step + 1]}`) }}
					<ChevronRight class="h-4 w-4" />
				</ShadButton>
				<ShadButton v-else :disabled="saving" data-testid="provider-save" @click="save">
					<Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
					{{ t('setup.save') }}
				</ShadButton>
			</div>
		</div>
	</SettingsPage>
</template>

<script setup lang="ts">
import {ArrowLeft, Check, ChevronRight, CircleCheck, CircleX, Loader2, PlugZap, Search, Server} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import type {ProviderResponse} from '~/types/generated/ProviderResponse';
import {CLOUD_TEMPLATES, type CloudTemplate} from '~/utils/cloudProviders';
import {HOSTED_TEMPLATES, hostedTemplateOf, type HostedTemplate} from '~/utils/providerTemplates';
import {CHAT_PROTOCOLS} from '~/types/generated/protocols';

const STEPS = ['choose', 'connect', 'endpoints', 'models', 'costs', 'review'] as const;

const store = useMainStore();
const router = useRouter();
const t = (key: string, params?: Record<string, string | number>) => store.getTranslation(`settings.providers.${key}`, params);
const setup = useProviderSetup();

const step = ref(0);
const reached = ref(0);
const search = ref('');
const saving = ref(false);
const configured = ref<ProviderResponse[]>([]);
const chosenName = ref('');

watch(step, value => (reached.value = Math.max(reached.value, value)));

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
	reached.value = 1;
	step.value = 1;
}

function stepProblem(): string | null {
	const current = STEPS[step.value];
	if (current === 'connect' && setup.editableEndpoint && !setup.form.baseUrl.trim()) return 'settings.providers.setup.base_url_required';
	if (current === 'connect' && !setup.form.name.trim() && !setup.hosted) return 'settings.providers.setup.name_required';
	if (current === 'models' && setup.form.fixedModels) return setup.problem() === 'settings.providers.models_invalid' ? 'settings.providers.models_invalid' : null;
	if (current === 'costs' && setup.problem() === 'settings.providers.reported_cost_invalid') return 'settings.providers.reported_cost_invalid';
	return null;
}

function next() {
	const problem = stepProblem();
	if (problem) {
		store.toast(store.getTranslation(problem), {type: 'error'});
		return;
	}
	step.value += 1;
}

const testMessage = computed(() => {
	const result = setup.testResult;
	if (!result) return '';
	if (!result.success) return result.message || t('test_failed');
	return result.endpoint_checked ? t('test_success', {count: result.models_found}) : t('test_fixed', {count: result.models_found});
});

const protocolName = (protocol: string) => store.getTranslation(`developer.protocol.${protocol}`);

const summary = computed(() => {
	const chat = setup.servedProtocols.filter(protocol => CHAT_PROTOCOLS.includes(protocol));
	const routes = setup.servedProtocols.filter(protocol => !CHAT_PROTOCOLS.includes(protocol));
	const cost = setup.form.reportedUnit;
	return [
		{step: 'connect', label: t('name'), value: setup.form.name || setup.hosted?.name || ''},
		{step: 'connect', label: t('base_url'), value: setup.baseUrl},
		{step: 'connect', label: t('setup.auth_title'), value: setup.form.googleAuth ? t('google_auth') : setup.form.apiKey ? t('api_key') : t('setup.no_key')},
		{
			step: 'endpoints',
			label: t('setup.chat_title'),
			value: chat.map(protocol => (protocol === setup.mainProtocol ? `${protocolName(protocol)} (${t('setup.chat_default')})` : protocolName(protocol))).join(', ') || t('setup.endpoints_own_api'),
		},
		{step: 'endpoints', label: t('setup.routes_title'), value: routes.map(protocolName).join(', ') || '—'},
		{step: 'models', label: t('setup.models_title'), value: setup.form.fixedModels ? setup.form.models.map(model => model.alias || model.id).join(', ') : t('setup.models_discover')},
		{step: 'costs', label: t('setup.costs_title'), value: t(`reported_cost_${cost}`) + (cost === 'currency' ? ` (${setup.form.reportedCurrency})` : '')},
	];
});

async function save() {
	const problem = setup.problem();
	if (problem) {
		store.toast(store.getTranslation(problem), {type: 'error'});
		return;
	}
	saving.value = true;
	try {
		const saved = await setup.save();
		store.toast(t('save_success'), {type: 'success'});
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
