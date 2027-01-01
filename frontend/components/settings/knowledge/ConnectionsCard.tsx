import {View, Text} from 'nsh';
import {useEmit, each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlLabel} from '../../../ui/html';
import SettingsRow from '../Row';
import {
	ShadButton,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadLabel,
	ShadInput,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadCheckbox,
	ShadDialogFooter,
} from '../../../ui';
import {computed, reactive, ref, watch} from '../../../lib/vue';
import {useMainStore} from '../../../stores';
import DefaultModelPicker from '../DefaultModelPicker';
import type {RagSetupResponse} from '../../../../legacy/types/generated/RagSetupResponse';
import type {ConnectionResponse} from '../../../../legacy/types/generated/ConnectionResponse';
import type {ConnectionTestResponse} from '../../../../legacy/types/generated/ConnectionTestResponse';
import type {ConnectionKind} from '../../../../legacy/types/generated/ConnectionKind';
import type {ConnectionMode} from '../../../../legacy/types/generated/ConnectionMode';
import type {ReindexEstimateResponse} from '../../../../legacy/types/generated/ReindexEstimateResponse';
import {ragErrorMessage, reindexEstimate, updateRagConnection, createRagConnection, deleteRagConnection, testRagConnection} from '../../../composables/api/rag';
import {errorMessage} from '../../../utils/format';
import {adminModelsPath} from '../../../composables/api/models';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsKnowledgeConnectionsCard(props: {setup: RagSetupResponse; canEdit: boolean} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const t = (key: string, params?: Record<string, string>) => store.getTranslation(`settings.knowledge_setup.connections.${key}`, params);

	const dialogOpen = ref(false);
	const saving = ref(false);
	const editing = ref<ConnectionResponse | null>(null);
	const testing = reactive(new Set<string>());
	const confirmDelete = ref(false);
	const results = reactive<Record<string, ConnectionTestResponse>>({});
	const pendingReindex = ref<{id: string; body: ReturnType<typeof requestBody>; estimate: ReindexEstimateResponse} | null>(null);

	const reindexDescription = computed(() => {
		const est = pendingReindex.value?.estimate;
		if (!est) return '';
		const cost = est.estimated_cost_usd != null ? `$${est.estimated_cost_usd.toFixed(4)}` : '$0.00';
		return t('reindex_confirm_description', {chunks: String(est.chunk_count), documents: String(est.document_count), cost});
	});

	const TARGETS = ['internal', 'postgres', 'external'] as const;

	const form = reactive({
		name: '',
		target: 'internal' as (typeof TARGETS)[number],
		kind: 'pgvector' as ConnectionKind,
		mode: 'managed' as ConnectionMode,
		url: '',
		secret: '',
		clearSecret: false,
		embeddingModelId: null as string | null,
		dimensions: null as number | null,
	});

	const internal = computed(() => !editing.value && form.target === 'internal');

	watch(
		() => form.target,
		target => {
			if (editing.value) return;
			form.mode = target === 'external' ? 'read_only' : 'managed';
			if (target !== 'external') form.kind = 'pgvector';
			if (target === 'internal') Object.assign(form, {url: '', secret: ''});
		}
	);

	function summary(item: ConnectionResponse): string {
		const parts = [item.kind === 'qdrant' ? 'Qdrant' : 'pgvector', t(`mode_${item.mode}`), item.url_from_env ? 'RAG_PGVECTOR_URL' : (item.url ?? t('main_database'))];
		if (item.embedding) parts.push(t('vector_size', {size: String(item.embedding.vector_size)}));
		else if (item.mode === 'managed') parts.push(t('needs_embedding'));
		if (item.reindexing && item.reindex_progress) parts.push(t('reindexing', {done: String(item.reindex_progress.done), total: String(item.reindex_progress.total)}));
		return parts.join(' · ');
	}

	function resultText(result: ConnectionTestResponse): string {
		if (!result.ok) return `${t('test_failed')}: ${store.getTranslation(`rag.store_error.${result.error}`)}`;
		const collections = result.collections.length > 0 ? t('collections', {names: result.collections.join(', ')}) : '';
		return [`${t('test_ok')} (${result.version})`, collections].filter(Boolean).join(' · ');
	}

	function openCreate() {
		editing.value = null;
		confirmDelete.value = false;
		Object.assign(form, {
			name: t('internal_name'),
			target: 'internal',
			kind: 'pgvector',
			mode: 'managed',
			url: '',
			secret: '',
			clearSecret: false,
			embeddingModelId: null,
			dimensions: null,
		});
		dialogOpen.value = true;
	}

	function openEdit(item: ConnectionResponse) {
		editing.value = item;
		confirmDelete.value = false;
		Object.assign(form, {
			name: item.name,
			kind: item.kind,
			mode: item.mode,
			url: item.url ?? '',
			secret: '',
			clearSecret: false,
			embeddingModelId: item.embedding?.model_id ?? null,
			dimensions: item.embedding?.dimensions ?? null,
		});
		dialogOpen.value = true;
	}

	function requestBody() {
		const secret = form.clearSecret ? '' : form.secret || null;
		return {
			name: form.name.trim(),
			kind: form.kind,
			mode: form.mode,
			url: form.url.trim() || null,
			secret,
			embedding:
				form.mode === 'managed' && form.embeddingModelId
					? {model_id: form.embeddingModelId, dimensions: form.dimensions && form.dimensions > 0 ? Math.round(form.dimensions) : null}
					: null,
		};
	}

	async function run(action: () => Promise<RagSetupResponse>, successKey: string, errorKey: string, id?: string) {
		saving.value = true;
		try {
			emit('changed', await action());
			if (id) delete results[id];
			dialogOpen.value = false;
			store.toast(t(successKey), {type: 'success'});
		} catch (error: any) {
			store.toast(t(errorKey), {type: 'error', description: ragErrorMessage(error, '')});
		} finally {
			saving.value = false;
		}
	}

	async function save() {
		const body = requestBody();
		const target = editing.value;
		if (target && target.mode === 'managed' && body.embedding) {
			const prev = target.embedding;
			const changed = !prev || prev.model_id !== body.embedding.model_id || (prev.dimensions ?? null) !== (body.embedding.dimensions ?? null);
			if (changed) {
				saving.value = true;
				try {
					const estimate = await reindexEstimate(target.id, body.embedding);
					if (estimate.conflicting_knowledge_bases.length > 0) {
						store.toast(t('save_error'), {
							type: 'error',
							description: store.getTranslation('rag.error.connection_model_conflict', {names: estimate.conflicting_knowledge_bases.join(', ')}),
						});
						return;
					}
					if (estimate.chunk_count > 0) {
						pendingReindex.value = {id: target.id, body, estimate};
						return;
					}
				} catch (error: any) {
					store.toast(t('save_error'), {type: 'error', description: ragErrorMessage(error, '')});
					return;
				} finally {
					saving.value = false;
				}
			}
		}
		await run(() => (target ? updateRagConnection(target.id, body) : createRagConnection(body)), 'saved', 'save_error', target?.id);
	}

	async function confirmReindex() {
		const pending = pendingReindex.value;
		if (!pending) return;
		pendingReindex.value = null;
		await run(() => updateRagConnection(pending.id, pending.body), 'saved', 'save_error', pending.id);
	}

	function remove() {
		const target = editing.value;
		if (!target) return;
		if (!confirmDelete.value) {
			confirmDelete.value = true;
			return;
		}
		run(() => deleteRagConnection(target.id), 'deleted', 'delete_error', target.id);
	}

	async function test(item: ConnectionResponse) {
		testing.add(item.id);
		try {
			results[item.id] = await testRagConnection(item.id);
		} catch (error: any) {
			store.toast(t('test_failed'), {type: 'error', description: errorMessage(error, '')});
		} finally {
			testing.delete(item.id);
		}
	}

	return (
		<View class='shrink min-w-auto block mt-6 rounded-lg border border-border bg-card p-6' testID='knowledge-connections'>
			<View class='mb-4 flex items-start justify-between gap-4'>
				<View class='shrink min-w-auto block'>
					<Text class='text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
						{t('title')}
					</Text>
					<Text class='mt-0.5 text-xs text-muted-foreground' web={{element: 'p'}}>
						{t('description')}
					</Text>
				</View>
				<If when={props.canEdit}>
					<ShadButton size='sm' testID='knowledge-connection-add' onClick={openCreate}>
						<Text class='shrink min-w-auto'>{t('add')}</Text>
					</ShadButton>
				</If>
			</View>
			<If when={props.setup.connections.length === 0}>
				<Text class='text-sm text-muted-foreground' testID='knowledge-connections-empty' web={{element: 'p'}}>
					{t('empty')}
				</Text>
			</If>
			<Each of={each(props.setup.connections)} key={item => item.id}>
				{item => (
					<SettingsRow label={item().name} hint={summary(item())} managed={item().managed_by_config_file} testID={`knowledge-connection-${item().name}`}>
						<View class='flex flex-col items-end gap-1'>
							<View class='shrink flex gap-2'>
								<ShadButton
									variant='outline'
									size='sm'
									disabled={testing.has(item().id)}
									testID={`knowledge-connection-test-${item().name}`}
									onClick={() => {
										test(item());
									}}
								>
									<Text class='shrink min-w-auto'>{t('test')}</Text>
								</ShadButton>
								<If when={!item().managed_by_config_file}>
									<ShadButton
										variant='outline'
										size='sm'
										disabled={!props.canEdit}
										testID={`knowledge-connection-configure-${item().name}`}
										onClick={() => {
											openEdit(item());
										}}
									>
										<Text class='shrink min-w-auto'>{t('configure')}</Text>
									</ShadButton>
								</If>
							</View>
							<If when={results[item().id]}>
								<Text
									class={cx('shrink max-w-xs text-right text-xs', results[item().id]!.ok ? 'text-muted-foreground' : 'text-destructive')}
									testID={`knowledge-connection-result-${item().name}`}
									web={{element: 'p'}}
								>
									{resultText(results[item().id]!)}
								</Text>
							</If>
						</View>
					</SettingsRow>
				)}
			</Each>
			<ShadDialog
				open={dialogOpen.value}
				onUpdateOpen={($value: any) => {
					dialogOpen.value = $value;
				}}
			>
				<ShadDialogContent class='max-h-[90vh] overflow-y-auto sm:max-w-[560px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{editing.value ? editing.value.name : t('add')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{t('description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<View class='block space-y-4 py-2'>
						<View class='block space-y-2'>
							<ShadLabel for='knowledge-connection-name'>
								<Text class='shrink min-w-auto'>{t('name')}</Text>
							</ShadLabel>
							<ShadInput
								id='knowledge-connection-name'
								modelValue={form.name}
								onUpdateModelValue={($value: any) => {
									form.name = $value;
								}}
								testID='knowledge-connection-name'
								autocomplete='off'
							/>
						</View>
						<If when={!editing.value}>
							<View class='block space-y-2'>
								<ShadLabel>
									<Text class='shrink min-w-auto'>{t('target')}</Text>
								</ShadLabel>
								<ShadSelect
									modelValue={form.target}
									onUpdateModelValue={($value: any) => {
										form.target = $value;
									}}
								>
									<ShadSelectTrigger testID='knowledge-connection-target'>
										<ShadSelectValue />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<Each of={each(TARGETS)} key={target => target}>
											{target => (
												<ShadSelectItem value={target()} testID={`knowledge-connection-target-${target()}`}>
													<Text>{t(`target_${target()}`)}</Text>
												</ShadSelectItem>
											)}
										</Each>
									</ShadSelectContent>
								</ShadSelect>
								<If when={internal.value}>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{t('target_internal_hint')}
									</Text>
								</If>
							</View>
						</If>
						<If when={editing.value || form.target === 'external'}>
							<View class='grid gap-4 sm:grid-cols-2'>
								<View class='shrink block space-y-2'>
									<ShadLabel>
										<Text class='shrink min-w-auto'>{t('kind')}</Text>
									</ShadLabel>
									<ShadSelect
										modelValue={form.kind}
										onUpdateModelValue={($value: any) => {
											form.kind = $value;
										}}
										disabled={Boolean(editing.value)}
									>
										<ShadSelectTrigger testID='knowledge-connection-kind'>
											<ShadSelectValue />
										</ShadSelectTrigger>
										<ShadSelectContent>
											<ShadSelectItem value='pgvector'>
												<Text>pgvector</Text>
											</ShadSelectItem>
											<ShadSelectItem value='qdrant'>
												<Text>Qdrant</Text>
											</ShadSelectItem>
										</ShadSelectContent>
									</ShadSelect>
								</View>
								<If when={editing.value}>
									<View class='shrink block space-y-2'>
										<ShadLabel>
											<Text class='shrink min-w-auto'>{t('mode')}</Text>
										</ShadLabel>
										<ShadSelect
											modelValue={form.mode}
											onUpdateModelValue={($value: any) => {
												form.mode = $value;
											}}
											disabled
										>
											<ShadSelectTrigger testID='knowledge-connection-mode'>
												<ShadSelectValue />
											</ShadSelectTrigger>
											<ShadSelectContent>
												<ShadSelectItem value='managed'>
													<Text>{t('mode_managed')}</Text>
												</ShadSelectItem>
												<ShadSelectItem value='read_only'>
													<Text>{t('mode_read_only')}</Text>
												</ShadSelectItem>
											</ShadSelectContent>
										</ShadSelect>
									</View>
								</If>
							</View>
						</If>
						<If when={!editing.value}>
							<Text class='-mt-2 text-xs text-muted-foreground' web={{element: 'p'}}>
								{t('mode_hint')}
							</Text>
						</If>
						<If when={!internal.value}>
							<View class='block space-y-2'>
								<ShadLabel for='knowledge-connection-url'>
									<Text class='shrink min-w-auto'>{t('url')}</Text>
								</ShadLabel>
								<ShadInput
									id='knowledge-connection-url'
									modelValue={form.url}
									onUpdateModelValue={($value: any) => {
										form.url = $value;
									}}
									testID='knowledge-connection-url'
									autocomplete='off'
									placeholder={form.kind === 'pgvector' && form.mode === 'managed' ? t('main_database') : ''}
								/>
								<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
									{editing.value?.url_from_env ? t('url_from_env') : t(`url_hint_${form.kind}`)}
								</Text>
							</View>
						</If>
						<If when={!internal.value}>
							<View class='block space-y-2'>
								<ShadLabel for='knowledge-connection-secret'>
									<Text class='shrink min-w-auto'>{t(`secret_${form.kind}`)}</Text>
								</ShadLabel>
								<ShadInput
									id='knowledge-connection-secret'
									modelValue={form.secret}
									onUpdateModelValue={($value: any) => {
										form.secret = $value;
									}}
									type='password'
									testID='knowledge-connection-secret'
									autocomplete='new-password'
									placeholder={editing.value?.has_secret ? '••••••••' : ''}
									disabled={form.clearSecret}
								/>
								<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
									{t('secret_hint')}
								</Text>
								<If when={editing.value?.has_secret}>
									<HtmlLabel class='flex items-center gap-2 text-xs'>
										<ShadCheckbox
											modelValue={form.clearSecret}
											onUpdateModelValue={($value: any) => {
												form.clearSecret = $value;
											}}
											testID='knowledge-connection-clear-secret'
										/>
										<Text class='shrink min-w-auto'>{t('clear_secret')}</Text>
									</HtmlLabel>
								</If>
							</View>
						</If>
						<If when={form.mode === 'managed'}>
							<View class='block space-y-2'>
								<ShadLabel>
									<Text class='shrink min-w-auto'>{t('embedding_model')}</Text>
								</ShadLabel>
								<DefaultModelPicker
									modelValue={form.embeddingModelId}
									onUpdateModelValue={($value: any) => {
										form.embeddingModelId = $value;
									}}
									endpoint={adminModelsPath}
									selectedModelEndpoint={adminModelsPath}
									valueMode='uuid'
									placeholder={t('embedding_none')}
									params={{type: 'embedding'}}
								/>
								<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
									{t('embedding_model_hint')}
								</Text>
							</View>
							<If when={form.embeddingModelId}>
								<View class='block space-y-2'>
									<ShadLabel for='knowledge-connection-dimensions'>
										<Text class='shrink min-w-auto'>{t('dimensions')}</Text>
									</ShadLabel>
									<ShadInput
										class='w-32'
										id='knowledge-connection-dimensions'
										modelValue={form.dimensions}
										onUpdateModelValue={($value: any) => {
											form.dimensions = $value === '' ? '' : Number($value);
										}}
										type='number'
										min='1'
										max='4000'
										testID='knowledge-connection-dimensions'
									/>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{t('dimensions_hint')}
									</Text>
								</View>
							</If>
						</If>
					</View>
					<ShadDialogFooter class='gap-2 sm:gap-0'>
						<If when={editing.value}>
							<ShadButton class='mr-auto' variant='destructive' disabled={saving.value} testID='knowledge-connection-remove' onClick={remove}>
								<Text class='shrink min-w-auto'>{confirmDelete.value ? t('delete_confirm') : store.getTranslation('common.delete')}</Text>
							</ShadButton>
						</If>
						<View class='flex flex-row gap-2'>
							<ShadButton
								variant='outline'
								onClick={() => {
									dialogOpen.value = false;
								}}
							>
								<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
							</ShadButton>
							<ShadButton disabled={form.name.trim() === '' || saving.value} testID='knowledge-connection-save' onClick={save}>
								<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
							</ShadButton>
						</View>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
			<ShadDialog open={pendingReindex.value !== null} onUpdateOpen={open => !open && (pendingReindex.value = null)}>
				<ShadDialogContent>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{t('reindex_confirm_title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{reindexDescription.value}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								pendingReindex.value = null;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton disabled={saving.value} testID='knowledge-connection-reindex-confirm' onClick={confirmReindex}>
							<Text class='shrink min-w-auto'>{t('reindex_confirm')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</View>
	);
}
