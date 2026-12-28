<template>
	<div class="flex min-h-0 flex-1 flex-col" data-testid="sampling-panel">
		<div class="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
			<div class="space-y-2">
				<ShadLabel for="chat-system-prompt">{{ store.getTranslation('chat.composer.system_prompt') }}</ShadLabel>
				<ShadTextarea
					id="chat-system-prompt"
					v-model="systemPrompt"
					data-testid="chat-system-prompt"
					class="min-h-28 max-h-56 resize-y"
					:placeholder="store.getTranslation('chat.composer.system_prompt_placeholder')"
					aria-describedby="chat-system-prompt-hint"
					maxlength="50000"
				/>
				<p id="chat-system-prompt-hint" class="text-xs text-muted-foreground">{{ store.getTranslation('chat.composer.system_prompt_hint') }}</p>
			</div>
			<slot />
			<ShadSeparator />
			<div>
				<div class="flex items-center justify-between gap-2">
					<h3 class="text-sm font-semibold text-foreground">{{ t('title') }}</h3>
					<ShadButton variant="ghost" size="sm" class="text-xs text-muted-foreground" data-testid="sampling-reset" :disabled="saving" @click="resetSampling">
						{{ presetDefaults ? store.getTranslation('presets.sampling.reset') : t('reset') }}
					</ShadButton>
				</div>
				<p class="text-xs text-muted-foreground">{{ t('description') }}</p>
				<p v-if="presetDefaults" class="mt-2 rounded-md bg-primary/10 px-2 py-1.5 text-xs text-primary" data-testid="sampling-preset-defaults">
					{{ store.getTranslation('presets.sampling.defaults', {preset: presetName, values: presetDefaults}) }}
				</p>
			</div>

			<div class="space-y-3">
				<ParamCard
					v-for="p in sliders"
					:key="p.key"
					v-model="form[p.key]"
					:data-testid="`sampling-param-${p.key}`"
					:label="editor(p.key)"
					:tooltip="editor(`${p.key}_tooltip`)"
					:enabled="form[p.key] !== null"
					:display="form[p.key] === null ? undefined : p.show(form[p.key] as number)"
					:min="p.min"
					:max="p.max"
					:step="p.step"
					:labels="p.labels"
					@toggle="toggle(p.key, presetValue(p.key) ?? p.def)"
				/>
				<ParamCard
					data-testid="sampling-param-seed"
					:label="editor('seed')"
					:tooltip="editor('seed_tooltip')"
					:enabled="form.seed !== null"
					@toggle="toggle('seed', presetValue('seed') ?? 42)"
				>
					<ShadInput v-model.number="form.seed" type="number" step="1" class="h-8 text-xs font-mono" :placeholder="editor('seed_placeholder')" />
				</ParamCard>
			</div>

			<div class="space-y-2">
				<div>
					<p class="text-sm font-medium text-foreground">{{ t('custom') }}</p>
					<p class="text-xs text-muted-foreground">{{ t('custom_description') }}</p>
				</div>
				<div v-for="(field, idx) in customFields" :key="idx" class="flex gap-1.5" data-testid="sampling-custom-field">
					<ShadInput v-model="field.key" class="h-8 text-xs font-mono w-2/5" :placeholder="t('custom_key')" data-testid="sampling-custom-key" />
					<ShadInput v-model="field.value" class="h-8 text-xs font-mono flex-1" :placeholder="t('custom_value')" data-testid="sampling-custom-value" />
					<ShadButton variant="ghost" size="icon" class="h-8 w-8 flex-shrink-0" :aria-label="t('remove_custom')" @click="customFields.splice(idx, 1)">
						<X class="h-3.5 w-3.5" />
					</ShadButton>
				</div>
				<ShadButton variant="outline" size="sm" class="h-8 w-full text-xs" data-testid="sampling-add-custom" @click="customFields.push({key: '', value: ''})">
					<Plus class="h-3.5 w-3.5" />
					{{ t('add_custom') }}
				</ShadButton>
			</div>
		</div>
		<div class="flex shrink-0 justify-end gap-2 border-t p-4">
			<ShadSheetClose as-child>
				<ShadButton variant="ghost" size="sm" :disabled="saving">{{ store.getTranslation('common.cancel') }}</ShadButton>
			</ShadSheetClose>
			<ShadButton size="sm" data-testid="sampling-save" :disabled="saving" @click="save">
				<Loader2 v-if="saving" class="h-3.5 w-3.5 animate-spin" />
				{{ t('save') }}
			</ShadButton>
		</div>
	</div>
</template>

<script setup lang="ts">
import {Loader2, Plus, X} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useModelStore} from '~/stores/modelStore';
import type {ChatSampling} from '~/types/chat';
import ParamCard from '~/components/settings/models/ParamCard.vue';

type NumericKey = 'temperature' | 'top_p' | 'max_tokens' | 'frequency_penalty' | 'presence_penalty' | 'seed';
type SliderParam = {key: Exclude<NumericKey, 'seed'>; def: number; min: number; max: number; step: number; show: (v: number) => string; labels: string[]};

const store = useMainStore();
const chatStore = useChatStore();
const modelStore = useModelStore();

const preset = computed(() => modelStore.selectedModel?.preset ?? null);
const presetName = computed(() => preset.value?.name ?? '');

function presetValue(key: NumericKey): number | null {
	const value = preset.value?.sampling[key];
	return typeof value === 'number' ? value : null;
}

const presetDefaults = computed(() => {
	const parts = numericKeys.filter(key => presetValue(key) !== null).map(key => `${editor(key)} ${presetValue(key)}`);
	return parts.length > 0 ? parts.join(', ') : null;
});

const t = (key: string) => store.getTranslation(`chat.sampling.${key}`);
const editor = (key: string) => store.getTranslation(`settings.models.editor.${key}`);

const fixed = (v: number) => v.toFixed(2);
const signed = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2);
const penalty = {min: -2, max: 2, step: 0.01, show: signed, labels: ['-2', '0', '+2']};

const sliders: SliderParam[] = [
	{key: 'temperature', def: 0.7, min: 0, max: 2, step: 0.01, show: fixed, labels: ['0', '2']},
	{key: 'top_p', def: 1, min: 0, max: 1, step: 0.01, show: fixed, labels: ['0', '1']},
	{key: 'max_tokens', def: 4096, min: 256, max: 128000, step: 256, show: v => v.toLocaleString(), labels: ['256', '128 000']},
	{key: 'frequency_penalty', def: 0, ...penalty},
	{key: 'presence_penalty', def: 0, ...penalty},
];

const numericKeys: NumericKey[] = ['temperature', 'top_p', 'max_tokens', 'frequency_penalty', 'presence_penalty', 'seed'];

const emit = defineEmits<{saved: []}>();
const current = chatStore.currentSampling;
const systemPrompt = ref(current.system_prompt ?? '');
const saving = ref(false);
const form = reactive<Record<NumericKey, number | null>>({temperature: null, top_p: null, max_tokens: null, frequency_penalty: null, presence_penalty: null, seed: null});
const customFields = ref(Object.entries(current.custom ?? {}).map(([key, value]) => ({key, value: JSON.stringify(value)})));

for (const key of numericKeys) form[key] = current[key] ?? null;

function resetSampling() {
	for (const key of numericKeys) form[key] = null;
	customFields.value = [];
}

function toggle(key: NumericKey, def: number) {
	form[key] = form[key] !== null ? null : def;
}

function parseValue(raw: string): unknown {
	try {
		return JSON.parse(raw);
	} catch {
		return raw;
	}
}

function buildSampling(): ChatSampling {
	const sampling: ChatSampling = {};
	if (systemPrompt.value.trim()) sampling.system_prompt = systemPrompt.value.trim();
	for (const key of numericKeys) {
		const value = form[key];
		if (typeof value === 'number' && Number.isFinite(value)) sampling[key] = value;
	}
	const custom: Record<string, unknown> = {};
	for (const field of customFields.value) {
		const key = field.key.trim();
		if (key) custom[key] = parseValue(field.value.trim());
	}
	if (Object.keys(custom).length > 0) sampling.custom = custom;
	return sampling;
}

async function save() {
	saving.value = true;
	try {
		await chatStore.saveSampling(buildSampling());
		emit('saved');
		store.toast(t('saved'), {type: 'success'});
	} catch (e: any) {
		store.toast(e?.data?.errors?.[0]?.message || t('save_failed'), {type: 'error'});
	} finally {
		saving.value = false;
	}
}
</script>
