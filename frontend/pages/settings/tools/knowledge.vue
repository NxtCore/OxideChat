<template>
	<SettingsPage :title="store.getTranslation('settings.tabs.knowledge_setup')" :description="store.getTranslation('settings.knowledge_setup.description')" :form="settingsForm">
		<template #leading>
			<ShadButton variant="ghost" size="icon" class="shrink-0" :aria-label="store.getTranslation('settings.tabs.tools')" data-testid="knowledge-setup-back" @click="navigateTo('/settings/tools')">
				<ArrowLeft class="h-4 w-4" />
			</ShadButton>
		</template>
		<template v-if="setup">
			<div class="rounded-lg border border-border bg-card p-6">
				<SettingsRow :label="store.getTranslation('settings.knowledge_setup.enabled')" :hint="store.getTranslation('settings.knowledge_setup.enabled_hint')">
					<NuxtLink to="/settings/tools" class="text-sm text-primary underline" data-testid="knowledge-status">
						{{ store.getTranslation(store.base?.rag?.enabled ? 'settings.knowledge_setup.status_on' : 'settings.knowledge_setup.status_off') }}
					</NuxtLink>
				</SettingsRow>

				<SettingsRow :label="store.getTranslation('settings.knowledge_setup.default_connection')" :hint="store.getTranslation('settings.knowledge_setup.default_connection_hint')" stacked>
					<ShadSelect v-model="defaultConnection" :disabled="!canEdit || settingsForm.saving">
						<ShadSelectTrigger data-testid="knowledge-default-connection">
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem :value="NONE">{{ store.getTranslation('settings.knowledge_setup.none') }}</ShadSelectItem>
							<ShadSelectItem v-for="connection in managedConnections" :key="connection.id" :value="connection.id">{{ connection.name }}</ShadSelectItem>
						</ShadSelectContent>
					</ShadSelect>
				</SettingsRow>

				<SettingsRow :label="store.getTranslation('settings.knowledge_setup.reranker')" :hint="store.getTranslation('settings.knowledge_setup.reranker_hint')" stacked>
					<DefaultModelPicker
						v-model="form.reranker.model_id"
						:disabled="!canEdit || settingsForm.saving"
						:endpoint="adminModelsPath"
						:selected-model-endpoint="adminModelsPath"
						value-mode="uuid"
						:placeholder="store.getTranslation('settings.knowledge_setup.reranker_none')"
						:params="{type: 'reranking'}"
					/>
				</SettingsRow>

				<SettingsRow v-if="form.reranker.model_id" :label="store.getTranslation('settings.knowledge_setup.top_n')">
					<ShadInput v-model.number="form.reranker.top_n" type="number" min="1" max="50" class="w-24" :disabled="!canEdit || settingsForm.saving" data-testid="knowledge-top-n" />
				</SettingsRow>

				<SettingsRow v-if="form.reranker.model_id" :label="store.getTranslation('settings.knowledge_setup.min_score')" :hint="store.getTranslation('settings.knowledge_setup.min_score_hint')">
					<ShadInput v-model="minScore" type="number" step="0.05" class="w-24" :disabled="!canEdit || settingsForm.saving" data-testid="knowledge-min-score" />
				</SettingsRow>
			</div>

			<div class="mt-6 rounded-lg border border-border bg-card p-6">
				<h3 class="mb-4 text-sm font-semibold text-foreground">{{ store.getTranslation('settings.knowledge_setup.chunking_title') }}</h3>
				<SettingsRow :label="store.getTranslation('settings.knowledge_setup.chunk_size')" :hint="store.getTranslation('settings.knowledge_setup.chunk_size_hint')">
					<ShadInput v-model.number="form.chunking.chunk_size" type="number" min="100" max="2000" class="w-28" :disabled="!canEdit || settingsForm.saving" data-testid="knowledge-chunk-size" />
				</SettingsRow>
				<SettingsRow :label="store.getTranslation('settings.knowledge_setup.chunk_overlap')" :hint="store.getTranslation('settings.knowledge_setup.chunk_overlap_hint')">
					<ShadInput v-model.number="form.chunking.overlap_percent" type="number" min="0" max="50" class="w-28" :disabled="!canEdit || settingsForm.saving" data-testid="knowledge-chunk-overlap" />
				</SettingsRow>
			</div>

			<div class="mt-6 rounded-lg border border-border bg-card p-6" data-testid="knowledge-ocr">
				<h3 class="text-sm font-semibold text-foreground">{{ store.getTranslation('settings.knowledge_setup.ocr_title') }}</h3>
				<p class="mb-4 mt-1 text-xs text-muted-foreground">{{ store.getTranslation('settings.knowledge_setup.ocr_description') }}</p>
				<SettingsRow :label="store.getTranslation('settings.knowledge_setup.ocr_mode')" :hint="store.getTranslation(`settings.knowledge_setup.ocr_mode_hint.${form.ocr.mode}`)" stacked>
					<ShadSelect v-model="form.ocr.mode" :disabled="!canEdit || settingsForm.saving">
						<ShadSelectTrigger data-testid="knowledge-ocr-mode">
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem v-for="mode in OCR_MODES" :key="mode" :value="mode" :data-testid="`knowledge-ocr-mode-${mode}`">{{ store.getTranslation(`settings.knowledge_setup.ocr_mode_option.${mode}`) }}</ShadSelectItem>
						</ShadSelectContent>
					</ShadSelect>
				</SettingsRow>
				<template v-if="form.ocr.mode !== 'off'">
					<SettingsRow :label="store.getTranslation('settings.knowledge_setup.ocr_model')" :hint="store.getTranslation('settings.knowledge_setup.ocr_model_hint')" stacked>
						<DefaultModelPicker
							v-model="form.ocr.model_id"
							:disabled="!canEdit || settingsForm.saving"
							:endpoint="adminModelsPath"
							:selected-model-endpoint="adminModelsPath"
							value-mode="uuid"
							:placeholder="store.getTranslation('settings.knowledge_setup.ocr_model_none')"
							:params="{type: 'document_reader'}"
						/>
					</SettingsRow>
					<SettingsRow :label="store.getTranslation('settings.knowledge_setup.ocr_prompt')" :hint="store.getTranslation('settings.knowledge_setup.ocr_prompt_hint')" stacked>
						<ShadTextarea v-model="ocrPrompt" rows="7" class="font-mono text-xs" :disabled="!canEdit || settingsForm.saving" data-testid="knowledge-ocr-prompt" />
						<ShadButton v-if="form.ocr.system_prompt !== null" variant="link" size="sm" class="mt-1 h-auto px-0" :disabled="!canEdit || settingsForm.saving" data-testid="knowledge-ocr-prompt-reset" @click="form.ocr.system_prompt = null">
							{{ store.getTranslation('settings.knowledge_setup.ocr_prompt_reset') }}
						</ShadButton>
					</SettingsRow>
				</template>
			</div>

			<div v-if="setup.connections.length === 0" class="mt-6 rounded-lg border border-border bg-card p-6" data-testid="knowledge-setup-steps">
				<h3 class="text-sm font-semibold text-foreground">{{ store.getTranslation('settings.knowledge_setup.steps.title') }}</h3>
				<ol class="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
					<li v-for="step in ['connection', 'test', 'collection']" :key="step">{{ store.getTranslation(`settings.knowledge_setup.steps.${step}`) }}</li>
				</ol>
			</div>

			<SettingsKnowledgeConnectionsCard :setup="setup" :can-edit="canEdit" @changed="apply" />
		</template>
		<SettingsDetailSkeleton v-else-if="loading" :cards="3" :rows="3" />
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.knowledge', titleFallback: 'Knowledge Tools'});

import {ADMIN_RAG_EDIT} from '~/types/generated/permissions';
import {ArrowLeft} from 'lucide-vue-next';
import {computed, onBeforeUnmount, onMounted, reactive, ref, watch} from 'vue';
import {useMainStore} from '@/stores';
import DefaultModelPicker from '~/components/settings/DefaultModelPicker.vue';
import type {OcrMode} from '~/types/generated/OcrMode';
import type {RagSetupResponse} from '~/types/generated/RagSetupResponse';

const NONE = 'none';
const SECTIONS = ['reranker', 'defaults', 'chunking', 'ocr'] as const;
const OCR_MODES = ['off', 'fallback', 'always'] as const;

const store = useMainStore();
const canEdit = computed(() => store.hasPermission(ADMIN_RAG_EDIT));
const setup = ref<RagSetupResponse | null>(null);
const loading = ref(true);

const form = reactive({
	reranker: {model_id: null as string | null, top_n: 6, min_score: null as number | null},
	defaults: {connection_id: null as string | null},
	chunking: {chunk_size: 400, overlap_percent: 15},
	ocr: {mode: 'off' as OcrMode, model_id: null as string | null, system_prompt: null as string | null},
});

const ocrPrompt = computed({
	get: () => form.ocr.system_prompt ?? setup.value?.ocr.default_system_prompt ?? '',
	set: (value: string) => (form.ocr.system_prompt = value === setup.value?.ocr.default_system_prompt ? null : value),
});

const minScore = computed({
	get: () => (form.reranker.min_score === null ? '' : String(form.reranker.min_score)),
	set: (value: string) => {
		const trimmed = String(value).trim();
		form.reranker.min_score = trimmed === '' ? null : Number(trimmed);
	},
});

const managedConnections = computed(() => setup.value?.connections.filter(connection => connection.mode === 'managed') ?? []);
const defaultConnection = computed({
	get: () => form.defaults.connection_id ?? NONE,
	set: (value: string) => (form.defaults.connection_id = value === NONE ? null : value),
});

function fill(value: RagSetupResponse) {
	form.reranker = {...value.reranker};
	form.defaults = {...value.defaults};
	form.chunking = {...value.chunking};
	form.ocr = {mode: value.ocr.mode, model_id: value.ocr.model_id, system_prompt: value.ocr.system_prompt ?? null};
}

function apply(value: RagSetupResponse) {
	const previous = setup.value;
	const edited = JSON.parse(JSON.stringify(form)) as typeof form;
	setup.value = value;
	fill(value);
	settingsForm.markSaved();
	if (previous) {
		for (const section of SECTIONS) {
			const mine = edited[section] as Record<string, unknown>;
			const server = previous[section] as Record<string, unknown>;
			for (const key of Object.keys(mine)) {
				if (mine[key] !== server[key]) (form[section] as Record<string, unknown>)[key] = mine[key];
			}
		}
	}
	if (form.defaults.connection_id && !value.connections.some(connection => connection.id === form.defaults.connection_id)) form.defaults.connection_id = null;
}

const settingsForm = useSettingsForm({
	value: () => form,
	restore: saved => Object.assign(form, saved),
	canEdit: () => canEdit.value,
	savedKey: 'settings.knowledge_setup.save_success',
	errorKey: 'settings.knowledge_setup.save_error',
	validate: () => {
		if (!Number.isInteger(form.reranker.top_n) || form.reranker.top_n < 1 || form.reranker.top_n > 50) return 'rag.error.invalid_top_n';
		if (form.reranker.min_score !== null && !Number.isFinite(form.reranker.min_score)) return 'rag.error.invalid_min_score';
		if (!Number.isInteger(form.chunking.chunk_size) || form.chunking.chunk_size < 100 || form.chunking.chunk_size > 2000) return 'rag.error.invalid_chunking';
		if (!Number.isInteger(form.chunking.overlap_percent) || form.chunking.overlap_percent < 0 || form.chunking.overlap_percent > 50) return 'rag.error.invalid_chunking';
		if (form.ocr.mode !== 'off' && !form.ocr.model_id) return 'rag.error.ocr_model_required';
		return null;
	},
	save: async () => {
		try {
			const saved = await saveRagSetup(form);
			setup.value = saved;
			fill(saved);
		} catch (error: any) {
			throw new Error(ragErrorMessage(error, ''));
		}
	},
});

let pollTimer: ReturnType<typeof setInterval> | null = null;
let unmounted = false;

async function poll() {
	if (settingsForm.saving) return;
	const value = await ragSetup().catch(() => null);
	if (value && !unmounted && !settingsForm.saving) apply(value);
}

watch(
	() => setup.value?.connections.some(connection => connection.reindexing) ?? false,
	reindexing => {
		if (reindexing && !pollTimer && !unmounted) pollTimer = setInterval(() => void poll(), 3000);
		else if (!reindexing && pollTimer) {
			clearInterval(pollTimer);
			pollTimer = null;
		}
	},
);

onBeforeUnmount(() => {
	unmounted = true;
	if (pollTimer) clearInterval(pollTimer);
});

onMounted(async () => {
	try {
		apply(await ragSetup());
	} catch (error: any) {
		store.toast(store.getTranslation('settings.knowledge_setup.load_error'), {type: 'error', description: ragErrorMessage(error, '')});
	} finally {
		loading.value = false;
	}
});
</script>
