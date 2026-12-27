import {View, Text} from 'nsh';
import {each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlLabel} from '../../ui/html';
import {ShadPopover, ShadPopoverTrigger, ShadButton, ShadPopoverContent, ShadCheckbox} from '../../ui';
import {Settings2} from '../../lib/icons';
import {cn} from '../../lib/utils';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {useModelStore} from '../../stores/modelStore';
import {useKnowledgeStore} from '../../stores/knowledgeStore';
import {usePreferencesStore} from '../../stores/preferencesStore';
import {AGENTS_TOOL_NAME, KNOWLEDGE_TOOL_NAME} from '../../composables/useBuiltinToolTemplates';
import type {KnowledgeBaseResponse} from '../../../frontend/types/generated/KnowledgeBaseResponse';
import {baseModelId} from '../../../frontend/utils/presets';
import ReasoningSelector from './ReasoningSelector';
import SamplingSelector from './SamplingSelector';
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
		if (subagentModelVisible.value && subagentModelName.value)
			list.push({key: 'subagent-model', label: store.getTranslation('subagents.model.chip', {model: subagentModelName.value})});
		if (knowledgeVisible.value && attached > 0) list.push({key: 'knowledge', label: store.getTranslation('chat.composer.knowledge_chip', {count: attached})});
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
		<ShadPopover
			open={open.value}
			onUpdateOpen={($value: any) => {
				open.value = $value;
			}}
		>
			<ShadPopoverTrigger asChild>
				<ShadButton
					class={cx(cn('h-8 w-auto shrink-0 gap-1.5 px-2', chips.value.length > 0 ? 'text-primary' : 'text-muted-foreground'))}
					variant='ghost'
					testID='composer-settings'
					accessibilityLabel={triggerLabel.value}
				>
					<Settings2 class='h-4 w-4' />
					<Each of={each(chips.value)} key={chip => chip.key}>
						{chip => (
							<Text
								class='shrink hidden max-w-28 truncate rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium leading-none sm:inline-block'
								testID={`composer-chip-${chip().key}`}
							>
								{chip().label}
							</Text>
						)}
					</Each>
					<If when={chips.value.length > 0}>
						<Text class='shrink min-w-auto text-xs font-medium tabular-nums sm:hidden' testID='composer-settings-count'>
							{chips.value.length}
						</Text>
					</If>
				</ShadButton>
			</ShadPopoverTrigger>
			<ShadPopoverContent
				class='max-h-[var(--reka-popover-content-available-height)] w-72 overflow-y-auto max-w-[calc(100vw-1rem)] space-y-1 p-2'
				align='start'
				testID='composer-settings-panel'
			>
				<Text class='px-1 pb-1 text-sm font-semibold text-foreground' web={{element: 'p'}}>
					{store.getTranslation('chat.composer.settings')}
				</Text>
				<If when={showReasoning.value}>
					<View class='flex items-center justify-between gap-3 px-1' role='group' accessibilityLabel={store.getTranslation('chat.composer.reasoning')}>
						<Text class='shrink min-w-auto text-xs text-muted-foreground'>{store.getTranslation('chat.composer.reasoning')}</Text>
						<ReasoningSelector class='h-8 border-none! bg-transparent! shadow-none! hover:bg-muted/50' />
					</View>
				</If>
				<View class='flex items-center justify-between gap-3 px-1' role='group' accessibilityLabel={store.getTranslation('chat.sampling.title')}>
					<Text class='shrink min-w-auto text-xs text-muted-foreground'>{store.getTranslation('chat.sampling.title')}</Text>
					<SamplingSelector />
				</View>
				<If when={modelStore.providerSelectorVisible}>
					<View class='flex items-center justify-between gap-3 px-1' role='group' accessibilityLabel={store.getTranslation('chat.provider_selector.title')}>
						<Text class='shrink min-w-auto text-xs text-muted-foreground'>{store.getTranslation('chat.provider_selector.title')}</Text>
						<ProviderSelector class='h-8' />
					</View>
				</If>
				<If when={subagentModelVisible.value}>
					<View
						class='flex items-center justify-between gap-3 px-1'
						role='group'
						accessibilityLabel={store.getTranslation('subagents.model.label')}
						testID='composer-subagent-model'
					>
						<Text class='shrink min-w-auto text-xs text-muted-foreground'>{store.getTranslation('subagents.model.label')}</Text>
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
					<View
						class='block space-y-0.5 px-1 pt-1'
						role='group'
						accessibilityLabel={store.getTranslation('chat.composer.knowledge')}
						testID='composer-knowledge'
					>
						<Text class='min-h-6 pt-0.5'>
							<Text class='text-xs text-muted-foreground'>{store.getTranslation('chat.composer.knowledge')}</Text>
						</Text>
						<Each of={each(knowledgeStore.usable)} key={base => base.id}>
							{base => (
								<HtmlLabel
									class={cx(
										'flex items-center gap-2 rounded-md px-1 py-1 text-sm text-foreground',
										knowledgeAllowed(base()) ? 'cursor-pointer hover:bg-muted/50' : 'cursor-not-allowed opacity-60'
									)}
									accessibilityHint={
										knowledgeAllowed(base()) ? (base().description ?? '') : store.getTranslation('chat.composer.knowledge_not_allowed')
									}
									testID={`composer-knowledge-${base().name}`}
									data-disabled={!knowledgeAllowed(base())}
								>
									<ShadCheckbox
										modelValue={knowledgeStore.selected.includes(base().id)}
										disabled={!knowledgeAllowed(base()) && !knowledgeStore.selected.includes(base().id)}
										onUpdateModelValue={() => {
											toggleKnowledge(base().id);
										}}
									/>
									<Text class='min-w-0 flex-1 truncate'>{base().name}</Text>
									<If when={!knowledgeAllowed(base())}>
										<Text class='min-w-auto shrink-0 text-xs text-muted-foreground'>
											{store.getTranslation('chat.composer.knowledge_not_allowed')}
										</Text>
									</If>
								</HtmlLabel>
							)}
						</Each>
					</View>
				</If>
			</ShadPopoverContent>
		</ShadPopover>
	);
}
