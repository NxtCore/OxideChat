import {attributes} from '../../lib/page-parts';
import {View, Text} from 'nsh';
import {dom} from '../../lib/dom';
import {ShadSheet, ShadSheetTrigger, ShadButton, ShadSheetContent, ShadSheetHeader, ShadSheetTitle, ShadSheetDescription} from '../../ui';
import {Settings2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {useModelStore} from '../../stores/modelStore';
import {useKnowledgeStore} from '../../stores/knowledgeStore';
import {usePreferencesStore} from '../../stores/preferencesStore';
import {AGENTS_TOOL_NAME, KNOWLEDGE_TOOL_NAME} from '../../composables/useBuiltinToolTemplates';
import KnowledgeSelector from './KnowledgeSelector';
import {baseModelId} from '../../../frontend/utils/presets';
import ChatParameters from './ChatParameters';
import ProviderSelector from './ProviderSelector';
import DefaultModelPicker from '../settings/DefaultModelPicker';
import type {ModelList} from '../../../frontend/types/chat';
import {ref, computed, watch} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatSettingsMenu(props: ComponentProps) {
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
		() =>
			!!chatStore.activeChat &&
			!chatStore.activeChat.subagent &&
			preferencesStore.userTools.some(tool => tool.source_kind === 'BUILTIN' && tool.name === AGENTS_TOOL_NAME)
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
		{immediate: true}
	);

	watch(
		() => modelStore.providerSelectorVisible,
		visible => {
			if (visible) modelStore.loadProviderOptions();
		},
		{immediate: true}
	);

	return (
		<ShadSheet
			open={open.value}
			onUpdateOpen={($value: any) => {
				open.value = $value;
			}}
		>
			<ShadSheetTrigger asChild>
				<ShadButton
					class='relative text-muted-foreground'
					variant='ghost'
					size='icon-sm'
					testID='composer-settings'
					accessibilityLabel={triggerLabel.value}
					accessibilityHint={triggerLabel.value}
				>
					<Settings2 accessibilityElementsHidden />
					<If when={activeSettings.value.length}>
						<View class='shrink block absolute top-1 right-1 size-1.5 rounded-full bg-primary' testID='composer-settings-active' />
					</If>
				</ShadButton>
			</ShadSheetTrigger>
			<ShadSheetContent
				class='w-full max-w-md gap-0 sm:max-w-md'
				testID='composer-settings-panel'
				onOpenAutoFocus={() => {
					heading.value?.focus();
				}}
			>
				<ShadSheetHeader class='border-border border-b pr-12'>
					<ShadSheetTitle>
						<Text
							class='outline-none'
							ref={(el: any) => {
								heading.value = dom(el);
							}}
							{...attributes({tabindex: -1})}
						>
							{store.getTranslation('chat.composer.settings')}
						</Text>
					</ShadSheetTitle>
					<ShadSheetDescription class='sr-only'>
						<Text>{store.getTranslation('chat.sampling.description')}</Text>
					</ShadSheetDescription>
				</ShadSheetHeader>
				<ChatParameters
					onSaved={() => {
						open.value = false;
					}}
				>
					<If when={modelStore.providerSelectorVisible}>
						<View class='flex items-center justify-between gap-3' role='group' accessibilityLabel={store.getTranslation('chat.provider_selector.title')}>
							<Text class='shrink min-w-auto text-sm font-medium'>{store.getTranslation('chat.provider_selector.title')}</Text>
							<ProviderSelector class='h-8' />
						</View>
					</If>
					<If when={subagentModelVisible.value}>
						<View
							class='flex items-center justify-between gap-3'
							role='group'
							accessibilityLabel={store.getTranslation('subagents.model.label')}
							testID='composer-subagent-model'
						>
							<Text class='shrink min-w-auto text-sm font-medium'>{store.getTranslation('subagents.model.label')}</Text>
							<DefaultModelPicker
								class='max-w-40 text-xs'
								modelValue={chatStore.activeChat?.subagent_model_id ?? null}
								valueMode='uuid'
								placeholder={store.getTranslation('subagents.model.auto')}
								testID='composer-subagent-model-trigger'
								onUpdateModelValue={setSubagentModel}
								onSelected={model => (pickedSubagentModel.value = model)}
							/>
						</View>
					</If>
					<If when={knowledgeVisible.value}>
						<KnowledgeSelector options={knowledgeOptions.value} attachedCount={attachedCount.value} onToggle={toggleKnowledge} />
					</If>
				</ChatParameters>
			</ShadSheetContent>
		</ShadSheet>
	);
}
