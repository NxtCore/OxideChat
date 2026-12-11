<template>
	<ShadPopover v-model:open="open">
		<ShadPopoverTrigger as-child>
			<ShadButton
				variant="ghost"
				data-testid="composer-settings"
				:aria-label="triggerLabel"
				:class="cn('h-8 w-auto shrink-0 gap-1.5 px-2', chips.length > 0 ? 'text-primary' : 'text-muted-foreground')"
			>
				<Settings2 class="h-4 w-4" />
				<span
					v-for="chip in chips"
					:key="chip.key"
					:data-testid="`composer-chip-${chip.key}`"
					class="hidden max-w-28 truncate rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium leading-none sm:inline-block"
				>
					{{ chip.label }}
				</span>
				<span v-if="chips.length > 0" class="text-xs font-medium tabular-nums sm:hidden" data-testid="composer-settings-count">{{ chips.length }}</span>
			</ShadButton>
		</ShadPopoverTrigger>
		<ShadPopoverContent align="start" class="w-72 max-w-[calc(100vw-1rem)] space-y-1 p-2" data-testid="composer-settings-panel">
			<p class="px-1 pb-1 text-sm font-semibold text-foreground">{{ store.getTranslation('chat.composer.settings') }}</p>
			<div v-if="showReasoning" role="group" :aria-label="store.getTranslation('chat.composer.reasoning')" class="flex items-center justify-between gap-3 px-1">
				<span class="text-xs text-muted-foreground">{{ store.getTranslation('chat.composer.reasoning') }}</span>
				<ReasoningSelector class="h-8 border-none! bg-transparent! shadow-none! hover:bg-muted/50" />
			</div>
			<div role="group" :aria-label="store.getTranslation('chat.sampling.title')" class="flex items-center justify-between gap-3 px-1">
				<span class="text-xs text-muted-foreground">{{ store.getTranslation('chat.sampling.title') }}</span>
				<SamplingSelector />
			</div>
			<div v-if="modelStore.providerSelectorVisible" role="group" :aria-label="store.getTranslation('chat.provider_selector.title')" class="flex items-center justify-between gap-3 px-1">
				<span class="text-xs text-muted-foreground">{{ store.getTranslation('chat.provider_selector.title') }}</span>
				<ProviderSelector class="h-8" />
			</div>
			<div v-if="subagentModelVisible" role="group" :aria-label="store.getTranslation('subagents.model.label')" class="flex items-center justify-between gap-3 px-1" data-testid="composer-subagent-model">
				<span class="text-xs text-muted-foreground">{{ store.getTranslation('subagents.model.label') }}</span>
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
			<div v-if="knowledgeVisible" role="group" :aria-label="store.getTranslation('chat.composer.knowledge')" class="space-y-0.5 px-1 pt-1" data-testid="composer-knowledge">
				<span class="text-xs text-muted-foreground">{{ store.getTranslation('chat.composer.knowledge') }}</span>
				<label
					v-for="base in knowledgeStore.usable"
					:key="base.id"
					class="flex items-center gap-2 rounded-md px-1 py-1 text-sm text-foreground"
					:class="knowledgeAllowed(base) ? 'cursor-pointer hover:bg-muted/50' : 'cursor-not-allowed opacity-60'"
					:title="knowledgeAllowed(base) ? (base.description ?? '') : store.getTranslation('chat.composer.knowledge_not_allowed')"
					:data-testid="`composer-knowledge-${base.name}`"
					:data-disabled="!knowledgeAllowed(base)"
				>
					<ShadCheckbox
						:model-value="knowledgeStore.selected.includes(base.id)"
						:disabled="!knowledgeAllowed(base) && !knowledgeStore.selected.includes(base.id)"
						@update:model-value="toggleKnowledge(base.id)"
					/>
					<span class="min-w-0 flex-1 truncate">{{ base.name }}</span>
					<span v-if="!knowledgeAllowed(base)" class="shrink-0 text-xs text-muted-foreground">{{ store.getTranslation('chat.composer.knowledge_not_allowed') }}</span>
				</label>
			</div>
			<div v-if="mcpStore.connections.length > 0" role="group" :aria-label="store.getTranslation('chat.composer.mcp_accounts')" class="space-y-0.5 px-1 pt-1" data-testid="composer-mcp-accounts">
				<span class="text-xs text-muted-foreground">{{ store.getTranslation('chat.composer.mcp_accounts') }}</span>
				<label
					v-for="connection in mcpStore.connections"
					:key="connection.id"
					class="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-sm text-foreground hover:bg-muted/50"
					:title="connection.account ?? ''"
					:data-testid="`composer-mcp-account-${connection.label}`"
				>
					<ShadCheckbox :model-value="!mcpStore.excluded.includes(connection.id)" @update:model-value="mcpStore.toggle(connection.id)" />
					<span class="min-w-0 flex-1 truncate">{{ connection.server_name }} · {{ connection.label }}</span>
				</label>
			</div>
		</ShadPopoverContent>
	</ShadPopover>
</template>

<script setup lang="ts">
import {Settings2} from 'lucide-vue-next';
import {cn} from '~/lib/utils';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useModelStore} from '~/stores/modelStore';
import {useKnowledgeStore} from '~/stores/knowledgeStore';
import {useMcpConnectionStore} from '~/stores/mcpConnectionStore';
import {usePreferencesStore} from '~/stores/preferencesStore';
import {AGENTS_TOOL_NAME, KNOWLEDGE_TOOL_NAME} from '~/composables/useBuiltinToolTemplates';
import type {KnowledgeBaseResponse} from '~/types/generated/KnowledgeBaseResponse';
import {baseModelId} from '~/utils/presets';
import ReasoningSelector from './ReasoningSelector.vue';
import SamplingSelector from './SamplingSelector.vue';
import ProviderSelector from './ProviderSelector.vue';
import DefaultModelPicker from '~/components/settings/DefaultModelPicker.vue';
import type {ModelList} from '~/types/chat';

const store = useMainStore();
const chatStore = useChatStore();
const modelStore = useModelStore();
const knowledgeStore = useKnowledgeStore();
const mcpStore = useMcpConnectionStore();
const preferencesStore = usePreferencesStore();
const open = ref(false);
const knowledgeEnabled = computed(() => Boolean(store.base?.rag?.enabled));
/** Whether the knowledge base's model access lets it reach the selected model; the server checks this again. */
function knowledgeAllowed(base: KnowledgeBaseResponse) {
	const model = modelStore.selectedModel;
	return knowledgeStore.allowsModel(base, model ? baseModelId(model) : null);
}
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

const effortKeys: Record<string, string> = {minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'extra_high'};

const showReasoning = computed(() => !modelStore.selectedModel?.level && modelStore.hasConfigurableReasoningCapability(modelStore.selectedModel));

const reasoningLabel = computed(() => {
	if (!showReasoning.value) return null;
	const parts: string[] = [];
	const effort = modelStore.reasoningEffort;
	if (effort && effort !== 'none') parts.push(effortKeys[effort] ? store.getTranslation(`chat.reasoning_selector.${effortKeys[effort]}`) : effort);
	if (modelStore.reasoningBudget) parts.push(`${Math.round(modelStore.reasoningBudget / 1024)}K`);
	return parts.length > 0 ? parts.join(' / ') : null;
});

const chips = computed(() => {
	const list: {key: string; label: string}[] = [];
	if (reasoningLabel.value) list.push({key: 'reasoning', label: reasoningLabel.value});
	if (chatStore.samplingActiveCount > 0) {
		list.push({key: 'sampling', label: store.getTranslation('chat.composer.sampling_chip', {count: chatStore.samplingActiveCount})});
	}
	if (modelStore.providerSelectorVisible && modelStore.selectedProviderName) list.push({key: 'provider', label: modelStore.selectedProviderName});
	const attached = knowledgeStore.usable.filter(base => knowledgeStore.selected.includes(base.id) && knowledgeAllowed(base)).length;
	if (subagentModelVisible.value && subagentModelName.value) list.push({key: 'subagent-model', label: store.getTranslation('subagents.model.chip', {model: subagentModelName.value})});
	if (knowledgeVisible.value && attached > 0) list.push({key: 'knowledge', label: store.getTranslation('chat.composer.knowledge_chip', {count: attached})});
	const off = mcpStore.excluded.length;
	if (off > 0) list.push({key: 'mcp-accounts', label: store.getTranslation('chat.composer.mcp_accounts_chip', {count: off})});
	return list;
});

const triggerLabel = computed(() => {
	const title = store.getTranslation('chat.composer.settings');
	return chips.value.length > 0 ? `${title}: ${chips.value.map(chip => chip.label).join(', ')}` : title;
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

watch(open, isOpen => {
	if (isOpen) mcpStore.ensure();
});

watch(
	() => modelStore.providerSelectorVisible,
	visible => {
		if (visible) modelStore.loadProviderOptions();
	},
	{immediate: true},
);
</script>
