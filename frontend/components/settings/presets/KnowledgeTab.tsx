import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import {HtmlLabel} from '../../../ui/html';
import {ShadCheckbox, ShadButton} from '../../../ui';
import {useMainStore} from '../../../stores';
import {useKnowledgeStore} from '../../../stores/knowledgeStore';
import {usePreferencesStore} from '../../../stores/preferencesStore';
import {KNOWLEDGE_TOOL_NAME} from '../../../composables/useBuiltinToolTemplates';
import {computed, onMounted} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsPresetsKnowledgeTab(props: {form: {knowledge_base_ids: string[]; tool_ids: string[]}} & ComponentProps) {
	const preferencesStore = usePreferencesStore();
	const store = useMainStore();
	const knowledgeStore = useKnowledgeStore();
	const t = (key: string) => store.getTranslation(`presets.editor.knowledge.${key}`);

	const hidden = computed(() => (knowledgeStore.loaded ? props.form.knowledge_base_ids.filter(id => !knowledgeStore.usable.some(base => base.id === id)) : []));

	function toggle(id: string) {
		const ids = props.form.knowledge_base_ids;
		props.form.knowledge_base_ids = ids.includes(id) ? ids.filter(selected => selected !== id) : [...ids, id];
		const tool = preferencesStore.userTools.find(tool => tool.source_kind === 'BUILTIN' && tool.name === KNOWLEDGE_TOOL_NAME);
		if (tool && props.form.knowledge_base_ids.includes(id) && !props.form.tool_ids.includes(tool.id)) props.form.tool_ids = [...props.form.tool_ids, tool.id];
	}

	onMounted(() => {
		knowledgeStore.ensure();
		preferencesStore.ensureTools();
	});

	return (
		<View class='shrink min-w-auto block space-y-3' testID='preset-knowledge'>
			<View class='block'>
				<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
					{t('title')}
				</Text>
				<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
					{t('description')}
				</Text>
			</View>
			<If when={knowledgeStore.usable.length === 0}>
				<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
					{t('empty')}
				</Text>
			</If>
			<Each of={each(knowledgeStore.usable)} key={base => base.id}>
				{base => (
					<HtmlLabel
						class='flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-accent/30'
						testID={`preset-knowledge-${base().name}`}
					>
						<ShadCheckbox
							class='mt-0.5'
							modelValue={props.form.knowledge_base_ids.includes(base().id)}
							onUpdateModelValue={() => {
								toggle(base().id);
							}}
						/>
						<View class='shrink block min-w-0'>
							<Text class='block text-sm font-medium text-foreground'>{base().name}</Text>
							<If when={base().description}>
								<Text class='block truncate text-xs text-muted-foreground'>{base().description}</Text>
							</If>
						</View>
					</HtmlLabel>
				)}
			</Each>
			<Each of={each(hidden.value)} key={id => id}>
				{id => (
					<View
						class='flex items-center justify-between gap-3 rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground'
						testID='preset-knowledge-not-shared'
					>
						<Text class='shrink min-w-auto'>{t('not_shared')}</Text>
						<ShadButton
							type='button'
							variant='ghost'
							size='sm'
							onClick={() => {
								toggle(id());
							}}
						>
							<Text class='shrink min-w-auto'>{t('remove')}</Text>
						</ShadButton>
					</View>
				)}
			</Each>
			<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
				{t('note')}
			</Text>
		</View>
	);
}
