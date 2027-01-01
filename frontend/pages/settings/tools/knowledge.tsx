import {cx} from '../../../lib/utils';
import {View, Text} from 'nsh';
import {unref, each} from '../../../lib/vue';
import SettingsPage from '../../../components/settings/SettingsPage';
import SettingsRow from '../../../components/settings/Row';
import SettingsKnowledgeConnectionsCard from '../../../components/settings/knowledge/ConnectionsCard';
import SettingsDetailSkeleton from '../../../components/settings/DetailSkeleton';
import {ShadButton, ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem, ShadInput, ShadTextarea} from '../../../ui';
import {NuxtLink} from '../../../lib/nuxt';
import {ADMIN_RAG_EDIT} from '../../../../legacy/types/generated/permissions';
import {ArrowLeft} from '../../../lib/icons';
import {computed, onBeforeUnmount, onMounted, reactive, ref, watch} from '../../../lib/vue';
import {useMainStore} from '../../../stores';
import DefaultModelPicker from '../../../components/settings/DefaultModelPicker';
import type {OcrMode} from '../../../../legacy/types/generated/OcrMode';
import type {RagSetupResponse} from '../../../../legacy/types/generated/RagSetupResponse';
import {useSettingsForm} from '../../../composables/useSettingsForm';
import {useConfigFile} from '../../../composables/useConfigFile';
import {saveRagSetup, ragErrorMessage, ragSetup} from '../../../composables/api/rag';
import {navigateTo} from '../../../lib/nuxt';
import {adminModelsPath} from '../../../composables/api/models';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.knowledge', titleFallback: 'Knowledge Tools'};

export default function PagesSettingsToolsKnowledge(props: ComponentProps) {
	const NONE = 'none';
	const SECTIONS = ['reranker', 'defaults', 'chunking', 'ocr'] as const;
	const OCR_MODES = ['off', 'fallback', 'always'] as const;

	const store = useMainStore();
	const canEdit = computed(() => store.hasPermission(ADMIN_RAG_EDIT));
	const setup = ref<RagSetupResponse | null>(null);
	const loading = ref(true);
	const configFile = useConfigFile();

	const form = reactive({
		reranker: {model_id: null as string | null, top_n: 6, min_score: null as number | null},
		defaults: {connection_id: null as string | null},
		chunking: {chunk_size: 400, overlap_percent: 15},
		ocr: {mode: 'off' as OcrMode, model_id: null as string | null, system_prompt: null as string | null},
	});

	const fromFile = (part: 'storage' | 'reranker' | 'chunking' | 'document_reading') => configFile.manages(`knowledge_${part}`);
	const canChange = (part: Parameters<typeof fromFile>[0]) => canEdit.value && !settingsForm.saving && !fromFile(part);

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
			if (!Number.isInteger(form.chunking.overlap_percent) || form.chunking.overlap_percent < 0 || form.chunking.overlap_percent > 50)
				return 'rag.error.invalid_chunking';
			if (form.ocr.mode !== 'off' && !form.ocr.model_id && !fromFile('document_reading')) return 'rag.error.ocr_model_required';
			return null;
		},
		save: async () => {
			try {
				const saved = await saveRagSetup({...form, ocr: fromFile('document_reading') ? undefined : form.ocr});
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
		}
	);

	onBeforeUnmount(() => {
		unmounted = true;
		if (pollTimer) clearInterval(pollTimer);
	});

	onMounted(async () => {
		try {
			const [loaded] = await Promise.all([ragSetup(), configFile.load()]);
			apply(loaded);
		} catch (error: any) {
			store.toast(store.getTranslation('settings.knowledge_setup.load_error'), {type: 'error', description: ragErrorMessage(error, '')});
		} finally {
			loading.value = false;
		}
	});

	return (
		<SettingsPage
			title={store.getTranslation('settings.tabs.knowledge_setup')}
			description={store.getTranslation('settings.knowledge_setup.description')}
			form={unref(settingsForm)}
			leadingSlot={() => (
				<ShadButton
					class='shrink-0'
					variant='ghost'
					size='icon'
					accessibilityLabel={store.getTranslation('settings.tabs.tools')}
					testID='knowledge-setup-back'
					onClick={() => {
						navigateTo('/settings/tools');
					}}
				>
					<ArrowLeft class='h-4 w-4' />
				</ShadButton>
			)}
		>
			<If
				when={setup.value}
				else={
					<If when={loading.value}>
						<SettingsDetailSkeleton cards={3} rows={3} />
					</If>
				}
			>
				<View class='block rounded-lg border border-border bg-card p-6'>
					<SettingsRow label={store.getTranslation('settings.knowledge_setup.enabled')} hint={store.getTranslation('settings.knowledge_setup.enabled_hint')}>
						<NuxtLink class='text-sm text-primary underline' to='/settings/tools' testID='knowledge-status'>
							<Text>{store.getTranslation(store.base?.rag?.enabled ? 'settings.knowledge_setup.status_on' : 'settings.knowledge_setup.status_off')}</Text>
						</NuxtLink>
					</SettingsRow>
					<SettingsRow
						label={store.getTranslation('settings.knowledge_setup.default_connection')}
						hint={store.getTranslation('settings.knowledge_setup.default_connection_hint')}
						managed={fromFile('storage')}
						stacked
					>
						<ShadSelect
							modelValue={defaultConnection.value}
							onUpdateModelValue={($value: any) => {
								defaultConnection.value = $value;
							}}
							disabled={!canChange('storage')}
						>
							<ShadSelectTrigger testID='knowledge-default-connection'>
								<ShadSelectValue />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<ShadSelectItem value={NONE}>
									<Text>{store.getTranslation('settings.knowledge_setup.none')}</Text>
								</ShadSelectItem>
								<Each of={each(managedConnections.value)} key={connection => connection.id}>
									{connection => (
										<ShadSelectItem value={connection().id}>
											<Text>{connection().name}</Text>
										</ShadSelectItem>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
					</SettingsRow>
					<SettingsRow
						label={store.getTranslation('settings.knowledge_setup.reranker')}
						hint={store.getTranslation('settings.knowledge_setup.reranker_hint')}
						managed={fromFile('reranker')}
						stacked
					>
						<DefaultModelPicker
							modelValue={form.reranker.model_id}
							onUpdateModelValue={($value: any) => {
								form.reranker.model_id = $value;
							}}
							disabled={!canChange('reranker')}
							endpoint={adminModelsPath}
							selectedModelEndpoint={adminModelsPath}
							valueMode='uuid'
							placeholder={store.getTranslation('settings.knowledge_setup.reranker_none')}
							params={{type: 'reranking'}}
						/>
					</SettingsRow>
					<If when={form.reranker.model_id}>
						<SettingsRow label={store.getTranslation('settings.knowledge_setup.top_n')}>
							<ShadInput
								class='w-24'
								modelValue={form.reranker.top_n}
								onUpdateModelValue={($value: any) => {
									form.reranker.top_n = $value === '' ? '' : Number($value);
								}}
								type='number'
								min='1'
								max='50'
								disabled={!canChange('reranker')}
								testID='knowledge-top-n'
							/>
						</SettingsRow>
					</If>
					<If when={form.reranker.model_id}>
						<SettingsRow
							label={store.getTranslation('settings.knowledge_setup.min_score')}
							hint={store.getTranslation('settings.knowledge_setup.min_score_hint')}
						>
							<ShadInput
								class='w-24'
								modelValue={minScore.value}
								onUpdateModelValue={($value: any) => {
									minScore.value = $value;
								}}
								type='number'
								step='0.05'
								disabled={!canChange('reranker')}
								testID='knowledge-min-score'
							/>
						</SettingsRow>
					</If>
				</View>
				<View class='block mt-6 rounded-lg border border-border bg-card p-6'>
					<Text class='mb-4 text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
						{store.getTranslation('settings.knowledge_setup.chunking_title')}
					</Text>
					<SettingsRow
						label={store.getTranslation('settings.knowledge_setup.chunk_size')}
						hint={store.getTranslation('settings.knowledge_setup.chunk_size_hint')}
						managed={fromFile('chunking')}
					>
						<ShadInput
							class='w-28'
							modelValue={form.chunking.chunk_size}
							onUpdateModelValue={($value: any) => {
								form.chunking.chunk_size = $value === '' ? '' : Number($value);
							}}
							type='number'
							min='100'
							max='2000'
							disabled={!canChange('chunking')}
							testID='knowledge-chunk-size'
						/>
					</SettingsRow>
					<SettingsRow
						label={store.getTranslation('settings.knowledge_setup.chunk_overlap')}
						hint={store.getTranslation('settings.knowledge_setup.chunk_overlap_hint')}
						managed={fromFile('chunking')}
					>
						<ShadInput
							class='w-28'
							modelValue={form.chunking.overlap_percent}
							onUpdateModelValue={($value: any) => {
								form.chunking.overlap_percent = $value === '' ? '' : Number($value);
							}}
							type='number'
							min='0'
							max='50'
							disabled={!canChange('chunking')}
							testID='knowledge-chunk-overlap'
						/>
					</SettingsRow>
				</View>
				<View class='block mt-6 rounded-lg border border-border bg-card p-6' testID='knowledge-ocr'>
					<Text class='text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
						{store.getTranslation('settings.knowledge_setup.ocr_title')}
					</Text>
					<Text class='mb-4 mt-1 text-xs text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('settings.knowledge_setup.ocr_description')}
					</Text>
					<SettingsRow
						label={store.getTranslation('settings.knowledge_setup.ocr_mode')}
						hint={store.getTranslation(`settings.knowledge_setup.ocr_mode_hint.${form.ocr.mode}`)}
						managed={fromFile('document_reading')}
						stacked
					>
						<ShadSelect
							modelValue={form.ocr.mode}
							onUpdateModelValue={($value: any) => {
								form.ocr.mode = $value;
							}}
							disabled={!canChange('document_reading')}
						>
							<ShadSelectTrigger testID='knowledge-ocr-mode'>
								<ShadSelectValue />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<Each of={each(OCR_MODES)} key={mode => mode}>
									{mode => (
										<ShadSelectItem value={mode()} testID={`knowledge-ocr-mode-${mode()}`}>
											<Text>{store.getTranslation(`settings.knowledge_setup.ocr_mode_option.${mode()}`)}</Text>
										</ShadSelectItem>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
					</SettingsRow>
					<If when={form.ocr.mode !== 'off'}>
						<SettingsRow
							label={store.getTranslation('settings.knowledge_setup.ocr_model')}
							hint={store.getTranslation('settings.knowledge_setup.ocr_model_hint')}
							stacked
						>
							<DefaultModelPicker
								modelValue={form.ocr.model_id}
								onUpdateModelValue={($value: any) => {
									form.ocr.model_id = $value;
								}}
								disabled={!canChange('document_reading')}
								endpoint={adminModelsPath}
								selectedModelEndpoint={adminModelsPath}
								valueMode='uuid'
								placeholder={store.getTranslation('settings.knowledge_setup.ocr_model_none')}
								params={{type: 'document_reader'}}
							/>
						</SettingsRow>
						<SettingsRow
							label={store.getTranslation('settings.knowledge_setup.ocr_prompt')}
							hint={store.getTranslation('settings.knowledge_setup.ocr_prompt_hint')}
							stacked
						>
							<ShadTextarea
								class='font-mono text-xs'
								modelValue={ocrPrompt.value}
								onUpdateModelValue={($value: any) => {
									ocrPrompt.value = $value;
								}}
								rows='7'
								disabled={!canChange('document_reading')}
								testID='knowledge-ocr-prompt'
							/>
							<If when={form.ocr.system_prompt !== null}>
								<ShadButton
									class='mt-1 h-auto px-0'
									variant='link'
									size='sm'
									disabled={!canChange('document_reading')}
									testID='knowledge-ocr-prompt-reset'
									onClick={() => {
										form.ocr.system_prompt = null;
									}}
								>
									<Text class='shrink min-w-auto'>{store.getTranslation('settings.knowledge_setup.ocr_prompt_reset')}</Text>
								</ShadButton>
							</If>
						</SettingsRow>
					</If>
				</View>
				<If when={setup.value.connections.length === 0}>
					<View class='block mt-6 rounded-lg border border-border bg-card p-6' testID='knowledge-setup-steps'>
						<Text class='text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
							{store.getTranslation('settings.knowledge_setup.steps.title')}
						</Text>
						<View class={cx('block mt-3 list-decimal space-y-1 pl-5 text-sm text-muted-foreground')} web={{element: 'ol'}}>
							<Each of={each(['connection', 'test', 'collection'])} key={step => step}>
								{step => <Text web={{element: 'li'}}>{store.getTranslation(`settings.knowledge_setup.steps.${step()}`)}</Text>}
							</Each>
						</View>
					</View>
				</If>
				<SettingsKnowledgeConnectionsCard setup={setup.value} canEdit={canEdit.value} onChanged={apply} />
			</If>
		</SettingsPage>
	);
}
