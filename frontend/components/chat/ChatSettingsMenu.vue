<template>
	<ShadSheet v-model:open="open">
		<ShadSheetTrigger as-child>
			<ShadButton
				variant="ghost"
				size="icon-sm"
				data-testid="composer-settings"
				:aria-label="triggerLabel"
				:title="triggerLabel"
				class="relative text-muted-foreground"
			>
				<Settings2 aria-hidden="true" />
				<span v-if="activeSettings.length" class="absolute top-1 right-1 size-1.5 rounded-full bg-primary" data-testid="composer-settings-active" />
			</ShadButton>
		</ShadSheetTrigger>
		<ShadSheetContent class="w-full max-w-md gap-0 sm:max-w-md" data-testid="composer-settings-panel" @open-auto-focus.prevent="heading?.focus()">
			<ShadSheetHeader class="border-b pr-12">
				<ShadSheetTitle><span ref="heading" tabindex="-1" class="outline-none">{{ store.getTranslation('chat.composer.settings') }}</span></ShadSheetTitle>
				<ShadSheetDescription class="sr-only">{{ store.getTranslation('chat.sampling.description') }}</ShadSheetDescription>
			</ShadSheetHeader>
			<ChatParameters @saved="open = false">
				<div v-if="modelStore.providerSelectorVisible" role="group" :aria-label="store.getTranslation('chat.provider_selector.title')" class="flex items-center justify-between gap-3">
					<span class="text-sm font-medium">{{ store.getTranslation('chat.provider_selector.title') }}</span>
					<ProviderSelector class="h-8" />
				</div>
				<div v-if="subagentModelVisible" role="group" :aria-label="store.getTranslation('subagents.model.label')" class="flex items-center justify-between gap-3" data-testid="composer-subagent-model">
					<span class="text-sm font-medium">{{ store.getTranslation('subagents.model.label') }}</span>
					<DefaultModelPicker
						class="max-w-40 text-xs"
						:model-value="chatStore.activeChat?.subagent_model_id ?? null"
						value-mode="uuid"
						:placeholder="store.getTranslation('subagents.model.auto')"
						data-testid="composer-subagent-model-trigger"
						@update:model-value="setSubagentModel"
						@selected="model => (pickedSubagentModel = model)"
					/>
				</div>
				<KnowledgeSelector v-if="knowledgeVisible" :options="knowledgeOptions" :attached-count="attachedCount" @toggle="toggleKnowledge" />
			</ChatParameters>
		</ShadSheetContent>
	</ShadSheet>
</template>

<script setup lang="ts">
import {Settings2} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useModelStore} from '~/stores/modelStore';
import {useKnowledgeStore} from '~/stores/knowledgeStore';
import {usePreferencesStore} from '~/stores/preferencesStore';
import {AGENTS_TOOL_NAME, KNOWLEDGE_TOOL_NAME} from '~/composables/useBuiltinToolTemplates';
import KnowledgeSelector from './KnowledgeSelector.vue';
import {baseModelId} from '~/utils/presets';
import ChatParameters from './ChatParameters.vue';
import ProviderSelector from './ProviderSelector.vue';
import DefaultModelPicker from '~/components/settings/DefaultModelPicker.vue';
import type {ModelList} from '~/types/chat';

const store = useMainStore();
const chatStore = useChatStore();
const modelStore = useModelStore();
const knowledgeStore = useKnowledgeStore();
const preferencesStore = usePreferencesStore();
const open = ref(false);
const heading = ref<HTMLElement | null>(null);
const knowledgeEnabled = computed(() => Boolean(store.base?.rag?.enabled));
const knowledgeOptions = computed(() => {
	const model = modelStore.selectedModel;
	const modelId = model ? baseModelId(model) : null;
	return knowledgeStore.usable.map(base => ({
		base,
		allowed: knowledgeStore.allowsModel(base, modelId),
		selected: knowledgeStore.selected.includes(base.id),
	}));
});
/** The knowledge tool row; a turn searches the attached bases only while this tool is among its tools. */
const knowledgeTool = computed(() => preferencesStore.userTools.find(tool => tool.source_kind === 'BUILTIN' && tool.name === KNOWLEDGE_TOOL_NAME));
const knowledgeUsable = computed(() => {
	const tool = knowledgeTool.value;
	const preset = modelStore.selectedModel?.preset;
	return Boolean(tool) && !(preset?.tools_locked && !preset.tool_ids.includes(tool!.id));
});
const knowledgeVisible = computed(() => knowledgeEnabled.value && knowledgeUsable.value && knowledgeStore.usable.length > 0);

function toggleKnowledge(id: string) {
	knowledgeStore.toggle(id);
	const tool = knowledgeTool.value;
	if (tool && knowledgeStore.selected.includes(id) && !modelStore.enabledTools.includes(tool.id)) modelStore.toggleTool(tool.id);
}

/** The subagent model belongs to a saved main chat while the agents tool is on. */
const subagentModelVisible = computed(
	() => !!chatStore.activeChat && !chatStore.activeChat.subagent && preferencesStore.userTools.some(tool => tool.source_kind === 'BUILTIN' && tool.name === AGENTS_TOOL_NAME),
);
const pickedSubagentModel = ref<ModelList | null>(null);
const subagentModelName = computed(() => {
	const id = chatStore.activeChat?.subagent_model_id;
	if (!id) return null;
	return (pickedSubagentModel.value?.id === id ? pickedSubagentModel.value : modelStore.models.find(model => model.id === id))?.display_name ?? null;
});

async function setSubagentModel(value: string | null) {
	try {
		await chatStore.setSubagentModel(value);
	} catch {
		store.toast(store.getTranslation('subagents.model.save_failed'), {type: 'error'});
	}
}

const attachedCount = computed(() => knowledgeOptions.value.filter(option => option.selected && option.allowed).length);
const activeSettings = computed(() => {
	const labels: string[] = [];
	if (chatStore.currentSampling.system_prompt) labels.push(store.getTranslation('chat.composer.system_prompt'));
	if (chatStore.samplingActiveCount) labels.push(store.getTranslation('chat.composer.sampling_chip', {count: chatStore.samplingActiveCount}));
	if (modelStore.providerSelectorVisible && modelStore.selectedProviderName) labels.push(modelStore.selectedProviderName);
	if (subagentModelVisible.value && subagentModelName.value) labels.push(store.getTranslation('subagents.model.chip', {model: subagentModelName.value}));
	if (knowledgeVisible.value && attachedCount.value) labels.push(store.getTranslation('chat.composer.knowledge_chip', {count: attachedCount.value}));
	return labels;
});

const triggerLabel = computed(() => {
	const title = store.getTranslation('chat.composer.settings');
	return activeSettings.value.length ? `${title}: ${activeSettings.value.join(', ')}` : title;
});

watch(
	knowledgeEnabled,
	enabled => {
		if (!enabled) return;
		knowledgeStore.ensure();
		preferencesStore.ensureTools();
	},
	{immediate: true},
);

watch(
	() => modelStore.providerSelectorVisible,
	visible => {
		if (visible) modelStore.loadProviderOptions();
	},
	{immediate: true},
);
</script>
