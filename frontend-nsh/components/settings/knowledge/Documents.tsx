import {document} from '../../../lib/browser';
import {View, Text, Scroll} from 'nsh';
import {each, unref} from '../../../lib/vue';
import {dom} from '../../../lib/dom';
import {cx} from '../../../lib/utils';
import {HtmlDiv, HtmlInput} from '../../../ui/html';
import SettingsListSkeleton from '../ListSkeleton';
import SettingsAssignmentPicker from '../AssignmentPicker';
import {ShadButton, ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadDialogFooter, ShadSkeleton} from '../../../ui';
import {Eye, FileText, Loader2, Lock, RotateCw, Trash2, Upload} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {AssignmentOption} from '../../../../frontend/types/assignments';
import type {DocumentStatus} from '../../../../frontend/types/generated/DocumentStatus';
import type {RagDocumentResponse} from '../../../../frontend/types/generated/RagDocumentResponse';
import {ref, computed, onMounted, onBeforeUnmount} from '../../../lib/vue';
import {useAssignments} from '../../../composables/useAssignments';
import {useAssignmentOptions} from '../../../composables/useAssignmentOptions';
import {
	knowledgeDocuments,
	ragErrorMessage,
	uploadKnowledgeDocument,
	retryKnowledgeDocument,
	deleteKnowledgeDocument,
	knowledgeDocumentText,
	documentAssignmentsPath,
	ragDocErrorMessage,
} from '../../../composables/api/rag';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsKnowledgeDocuments(props: {id: string; canEdit: boolean} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string, params?: Record<string, string>) => store.getTranslation(`knowledge.documents.${key}`, params);

	const fileInput = ref<HTMLInputElement | null>(null);
	const loading = ref(true);
	const uploading = ref(false);
	const dragging = ref(false);
	const documents = ref<RagDocumentResponse[]>([]);
	const accessDoc = ref<RagDocumentResponse | null>(null);
	const textDoc = ref<RagDocumentResponse | null>(null);
	const textLoading = ref(false);
	const documentText = ref('');

	const {data: accessData, targets: accessTargets, isDirty: accessDirty, load: loadAccess, stage: stageAccess, save: storeAccess} = useAssignments({standalone: true});
	const accessSaving = ref(false);
	const {teams, roles, users, searchUsers, load: loadOptions} = useAssignmentOptions();
	const accessOptions = computed<AssignmentOption[]>(() => [...teams.value, ...roles.value, ...users.value]);

	let pollTimer: ReturnType<typeof setInterval> | null = null;
	let unmounted = false;
	let textRequest = 0;

	function needsPolling() {
		return documents.value.some(doc => doc.status === 'pending' || doc.status === 'processing' || doc.status === 'deleting');
	}

	function syncPolling() {
		if (unmounted) return;
		if (needsPolling() && !pollTimer) {
			pollTimer = setInterval(() => void refresh(true), 2000);
		} else if (!needsPolling() && pollTimer) {
			clearInterval(pollTimer);
			pollTimer = null;
		}
	}

	async function refresh(silent = false) {
		try {
			documents.value = await knowledgeDocuments(props.id);
			syncPolling();
		} catch (error: any) {
			if (!silent) store.toast(t('load_error'), {type: 'error', description: ragErrorMessage(error, '')});
		} finally {
			loading.value = false;
		}
	}

	function formatBytes(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	function metaSummary(doc: RagDocumentResponse): string {
		const parts = [formatBytes(doc.size_bytes)];
		if (doc.page_count) parts.push(t('pages', {count: String(doc.page_count)}));
		if (doc.chunk_count > 0) parts.push(t('chunks', {count: String(doc.chunk_count)}));
		return parts.join(' · ');
	}

	function statusClass(status: DocumentStatus): string {
		switch (status) {
			case 'ready':
				return 'bg-primary/10 text-primary';
			case 'failed':
				return 'bg-destructive/10 text-destructive';
			default:
				return 'bg-muted text-muted-foreground';
		}
	}

	async function uploadFiles(files: FileList | File[]) {
		const list = Array.from(files);
		if (!list.length) return;
		uploading.value = true;
		try {
			for (const file of list) {
				try {
					await uploadKnowledgeDocument(props.id, file);
					store.toast(t('upload_success'), {type: 'success'});
				} catch (error: any) {
					store.toast(t('upload_error'), {type: 'error', description: ragErrorMessage(error, '')});
				}
			}
			await refresh(true);
		} finally {
			uploading.value = false;
			if (fileInput.value) fileInput.value.value = '';
		}
	}

	function onSelect(event: Event) {
		const input = event.target as HTMLInputElement;
		if (input.files) void uploadFiles(input.files);
	}

	function onDrop(event: DragEvent) {
		dragging.value = false;
		if (event.dataTransfer?.files) void uploadFiles(event.dataTransfer.files);
	}

	async function retry(doc: RagDocumentResponse) {
		try {
			await retryKnowledgeDocument(props.id, doc.id);
			store.toast(t('retry_success'), {type: 'success'});
			await refresh(true);
		} catch (error: any) {
			store.toast(t('upload_error'), {type: 'error', description: ragErrorMessage(error, '')});
		}
	}

	async function remove(doc: RagDocumentResponse) {
		try {
			await deleteKnowledgeDocument(props.id, doc.id);
			store.toast(t('delete_success'), {type: 'success'});
			await refresh(true);
		} catch (error: any) {
			store.toast(t('delete_error'), {type: 'error', description: ragErrorMessage(error, '')});
		}
	}

	async function openText(doc: RagDocumentResponse) {
		const request = ++textRequest;
		textDoc.value = doc;
		documentText.value = '';
		textLoading.value = true;
		try {
			const text = (await knowledgeDocumentText(props.id, doc.id)).text ?? '';
			if (request === textRequest) documentText.value = text;
		} catch (error: any) {
			if (request !== textRequest) return;
			textDoc.value = null;
			store.toast(t('text_error'), {type: 'error', description: ragErrorMessage(error, '')});
		} finally {
			if (request === textRequest) textLoading.value = false;
		}
	}

	async function openAccess(doc: RagDocumentResponse) {
		accessDoc.value = doc;
		await Promise.all([loadAccess(documentAssignmentsPath(props.id, doc.id)), loadOptions()]);
	}

	function describeAccess(target: AssignmentOption) {
		return t(`access_effect.${target.kind}`, {name: target.label});
	}

	async function saveAccess() {
		accessSaving.value = true;
		try {
			await storeAccess();
			accessDoc.value = null;
			store.toast(store.getTranslation('assignments.save_success'), {type: 'success'});
			await refresh(true);
		} catch (e: any) {
			store.toast(store.getTranslation('assignments.save_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			accessSaving.value = false;
		}
	}

	onMounted(() => void refresh());

	onBeforeUnmount(() => {
		unmounted = true;
		if (pollTimer) clearInterval(pollTimer);
	});

	return (
		<View class='shrink min-w-auto block space-y-4' testID='knowledge-documents'>
			<View class='block'>
				<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
					{t('title')}
				</Text>
				<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
					{t('description')}
				</Text>
			</View>
			<If when={props.canEdit}>
				<HtmlDiv
					class={cx(
						'flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card px-6 py-8 text-center transition-colors hover:bg-accent/30',
						dragging.value ? 'border-primary bg-primary/5' : ''
					)}
					testID='knowledge-documents-dropzone'
					onClick={() => {
						fileInput.value?.click();
					}}
					onDragover={() => {
						dragging.value = true;
					}}
					onDragleave={() => {
						dragging.value = false;
					}}
					onDrop={onDrop}
				>
					<HtmlInput
						class='shrink hidden'
						ref={(el: any) => {
							fileInput.value = dom(el);
						}}
						type='file'
						multiple
						testID='knowledge-documents-input'
						onChange={onSelect}
					/>
					<If when={uploading.value} else={<Upload class='mb-2 h-6 w-6 text-primary' />}>
						<Loader2 class='mb-2 h-6 w-6 animate-spin text-primary' />
					</If>
					<Text class='shrink text-sm font-medium text-foreground' web={{element: 'p'}}>
						{uploading.value ? t('uploading') : t('drop_title')}
					</Text>
					<Text class='shrink mt-1 text-xs text-muted-foreground' web={{element: 'p'}}>
						{t('drop_hint')}
					</Text>
					<ShadButton
						class='mt-3'
						variant='outline'
						size='sm'
						disabled={uploading.value}
						testID='knowledge-documents-browse'
						onClick={() => {
							fileInput.value?.click();
						}}
					>
						<Text class='shrink min-w-auto'>{t('browse')}</Text>
					</ShadButton>
				</HtmlDiv>
			</If>
			<If
				when={loading.value}
				else={
					<If
						when={documents.value.length === 0}
						else={
							<View class='block space-y-2'>
								<Each of={each(documents.value)} key={doc => doc.id}>
									{doc => (
										<View
											class='flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-4 py-3'
											testID={`knowledge-document-${doc().filename}`}
										>
											<FileText class='h-4 w-4 shrink-0 text-muted-foreground' />
											<View class='block min-w-0 flex-1'>
												<View class='flex flex-wrap items-center gap-2'>
													<Text class='shrink truncate text-sm font-medium text-foreground'>{doc().filename}</Text>
													<View
														class={cx(
															'shrink min-w-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
															statusClass(doc().status)
														)}
														testID={`knowledge-document-status-${doc().filename}`}
													>
														<If when={doc().status === 'processing' || doc().status === 'deleting'}>
															<Loader2 class='h-3 w-3 animate-spin' />
														</If>
														<Text class='shrink min-w-auto'>{t(`status.${doc().status}`)}</Text>
													</View>
													<If when={doc().access_restricted}>
														<View
															class='shrink min-w-auto inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground'
															testID={`knowledge-document-restricted-${doc().filename}`}
														>
															<Lock class='h-3 w-3' />
															<Text class='shrink min-w-auto'>{t('restricted')}</Text>
														</View>
													</If>
												</View>
												<Text class='mt-0.5 text-xs text-muted-foreground' web={{element: 'p'}}>
													{metaSummary(doc())}
												</Text>
												<If when={doc().status === 'failed' && doc().error}>
													<Text
														class='mt-1 text-xs text-destructive'
														testID={`knowledge-document-error-${doc().filename}`}
														web={{element: 'p'}}
													>
														{ragDocErrorMessage(doc().error)}
													</Text>
												</If>
											</View>
											<View class='shrink min-w-auto flex items-center gap-2'>
												<If when={doc().status !== 'deleting'}>
													<ShadButton
														variant='ghost'
														size='icon'
														accessibilityLabel={t('view_text')}
														accessibilityHint={t('view_text')}
														testID={`knowledge-document-text-${doc().filename}`}
														onClick={() => {
															openText(doc());
														}}
													>
														<Eye class='h-4 w-4 text-muted-foreground' />
													</ShadButton>
												</If>
												<If when={props.canEdit && doc().status === 'failed' && doc().can_retry}>
													<ShadButton
														variant='outline'
														size='sm'
														testID={`knowledge-document-retry-${doc().filename}`}
														onClick={() => {
															retry(doc());
														}}
													>
														<RotateCw class='h-3.5 w-3.5' />
														<Text class='shrink min-w-auto'>{t('retry')}</Text>
													</ShadButton>
												</If>
												<If when={props.canEdit && doc().status !== 'deleting'}>
													<ShadButton
														variant='outline'
														size='sm'
														testID={`knowledge-document-access-${doc().filename}`}
														onClick={() => {
															openAccess(doc());
														}}
													>
														<Lock class='h-3.5 w-3.5' />
														<Text class='shrink min-w-auto'>{t('limit_access')}</Text>
													</ShadButton>
												</If>
												<If when={props.canEdit && doc().status !== 'deleting'}>
													<ShadButton
														variant='ghost'
														size='icon'
														accessibilityLabel={store.getTranslation('common.delete')}
														testID={`knowledge-document-delete-${doc().filename}`}
														onClick={() => {
															remove(doc());
														}}
													>
														<Trash2 class='h-4 w-4 text-muted-foreground hover:text-destructive' />
													</ShadButton>
												</If>
											</View>
										</View>
									)}
								</Each>
							</View>
						}
					>
						<Text class='py-6 text-center text-sm text-muted-foreground' testID='knowledge-documents-empty' web={{element: 'p'}}>
							{t('empty')}
						</Text>
					</If>
				}
			>
				<SettingsListSkeleton icon={false} rows={3} />
			</If>
			<ShadDialog open={accessDoc.value !== null} onUpdateOpen={open => !open && (accessDoc.value = null)}>
				<ShadDialogContent class='sm:max-w-[540px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{accessDoc.value ? t('access_title', {name: accessDoc.value.filename}) : ''}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{t('access_description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<If when={accessDoc.value}>
						<SettingsAssignmentPicker
							modelValue={unref(accessTargets)}
							options={accessOptions.value}
							kinds={unref(accessData)?.kinds ?? []}
							roles={[]}
							disabled={!unref(accessData)?.kinds.length}
							describe={describeAccess}
							emptyHint={t('access_empty')}
							testId='knowledge-document-access-picker'
							onUpdateModelValue={unref(stageAccess)}
							onSearch={unref(searchUsers)}
						/>
					</If>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								accessDoc.value = null;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton disabled={!unref(accessDirty) || accessSaving.value} testID='knowledge-document-access-save' onClick={saveAccess}>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
			<ShadDialog open={textDoc.value !== null} onUpdateOpen={open => !open && (textDoc.value = null)}>
				<ShadDialogContent class='sm:max-w-3xl'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{textDoc.value?.filename}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{t('text_description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<If
						when={textLoading.value}
						else={
							<If
								when={documentText.value}
								else={
									<Text class='py-6 text-center text-sm text-muted-foreground' testID='knowledge-document-text-empty' web={{element: 'p'}}>
										{t('text_empty')}
									</Text>
								}
							>
								<Scroll
									keyboardShouldPersistTaps='handled'
									class={cx('font-mono max-h-[60vh] whitespace-pre-wrap break-words rounded-lg border border-border bg-muted text-xs text-foreground')}
									contentClass='block p-3'
									testID='knowledge-document-text'
								>
									<Text>{documentText.value}</Text>
								</Scroll>
							</If>
						}
					>
						<View class='block space-y-2 rounded-lg border border-border p-3'>
							<Each of={each(6)} key={n => n}>
								{n => <ShadSkeleton class={cx('h-3', n() === 6 ? 'w-1/2' : 'w-full')} />}
							</Each>
						</View>
					</If>
				</ShadDialogContent>
			</ShadDialog>
		</View>
	);
}
