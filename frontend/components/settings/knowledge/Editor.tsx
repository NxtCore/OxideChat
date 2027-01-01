import {View, Text} from 'nsh';
import {unref, each} from '../../../lib/vue';
import SettingsPage from '../SettingsPage';
import SettingsDetailSkeleton from '../DetailSkeleton';
import SettingsConfigFileNotice from '../ConfigFileNotice';
import SettingsKnowledgeDocuments from './Documents';
import SettingsMarkdownField from '../MarkdownField';
import SettingsKnowledgeSourceForm from './SourceForm';
import SettingsKnowledgeSharing from './Sharing';
import SettingsKnowledgeAccessLabels from './AccessLabels';
import SettingsKnowledgeModelAccess from './ModelAccess';
import SettingsKnowledgeTestSearch from './TestSearch';
import {
	ShadButton,
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
	ShadLabel,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadInput,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadDialogFooter,
} from '../../../ui';
import {NuxtLink} from '../../../lib/nuxt';
import {ArrowLeft, Trash2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {ADMIN_RAG_EDIT, ADMIN_RAG_VIEW} from '../../../../legacy/types/generated/permissions';
import type {ExternalView} from '../../../../legacy/types/generated/ExternalView';
import type {KnowledgeBaseResponse} from '../../../../legacy/types/generated/KnowledgeBaseResponse';
import type {KnowledgePart} from '../../../../legacy/types/generated/KnowledgePart';
import type {KnowledgeScope} from '../../../../legacy/types/generated/KnowledgeScope';
import type {KnowledgeScopesResponse} from '../../../../legacy/types/generated/KnowledgeScopesResponse';
import type {ModelAccessResponse} from '../../../../legacy/types/generated/ModelAccessResponse';
import type {ModelTargets} from '../../../../legacy/types/generated/ModelTargets';
import {SEARCH_LANGUAGES, emptyView} from '../../../../legacy/utils/knowledge';
import {useRoute, useRouter} from '../../../lib/nuxt';
import {ref, computed, watch, reactive, toRaw, onMounted} from '../../../lib/vue';
import {useSettingsForm} from '../../../composables/useSettingsForm';
import {
	createKnowledgeBase,
	updateKnowledgeBase,
	knowledgeModelAccess,
	ragErrorMessage,
	saveKnowledgeModelAccess,
	deleteKnowledgeBase,
	knowledgeScopes,
	getKnowledgeBase,
} from '../../../composables/api/rag';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsKnowledgeEditor(props: ComponentProps) {
	const store = useMainStore();
	const route = useRoute();
	const router = useRouter();
	const t = (key: string) => store.getTranslation(`knowledge.editor.${key}`);

	const id = String(route.params.id);
	const isNew = id === 'new';
	const loading = ref(true);
	const notFound = ref(false);
	const deleteOpen = ref(false);
	const base = ref<KnowledgeBaseResponse | null>(null);
	const scopes = ref<KnowledgeScopesResponse | null>(null);
	const createKind = ref<'managed' | 'external'>('managed');

	const canAdminManage = computed(() => store.hasPermission(ADMIN_RAG_EDIT));
	const managedScopes = computed(() => Boolean(scopes.value && (scopes.value.personal || scopes.value.teams.length > 0 || scopes.value.installation)));
	const canCreateManaged = computed(() => Boolean(scopes.value?.managed_available) && managedScopes.value);
	const canCreateExternal = computed(() => (scopes.value ? scopes.value.external : canAdminManage.value));
	const isManaged = computed(() => (isNew ? createKind.value === 'managed' : base.value?.mode === 'managed'));

	const scopeOptions = computed<KnowledgeScope[]>(() => {
		if (!scopes.value) return ['personal'];
		const list: KnowledgeScope[] = [];
		if (scopes.value.personal) list.push('personal');
		if (scopes.value.teams.length > 0) list.push('team');
		if (scopes.value.installation) list.push('installation');
		return list;
	});

	const canManage = computed(() => (isNew ? managedScopes.value || canCreateExternal.value : !!base.value?.can_manage));
	const canEdit = computed(() => (isNew ? canManage.value : !!base.value?.can_edit));
	const fromFile = (part: KnowledgePart) => base.value?.managed_by_config_file.includes(part) ?? false;
	const canChange = computed(() => canEdit.value && !fromFile('settings'));
	const canView = computed(() => canAdminManage.value || store.hasPermission(ADMIN_RAG_VIEW));
	const canShareTab = computed(() => canView.value || !!base.value?.can_manage);
	const canSeeModels = computed(() => canEdit.value || canView.value);
	const canSearch = computed(() => canManage.value || !!base.value?.usable);

	const tabs = computed(() => {
		if (isNew) return isManaged.value ? ['general'] : ['general', 'source'];
		if (isManaged.value) {
			return ['documents', 'general', ...(canShareTab.value ? ['sharing'] : []), ...(canSeeModels.value ? ['models'] : []), ...(canSearch.value ? ['search'] : [])];
		}
		return ['general', ...(canView.value ? ['source', 'sharing', 'access'] : []), ...(canSeeModels.value ? ['models'] : []), ...(canSearch.value ? ['search'] : [])];
	});

	const currentTab = ref(String(route.query.tab ?? 'general'));
	const fileHint = computed(() => {
		if (['general', 'source'].includes(currentTab.value) && fromFile('settings')) return 'knowledge_base';
		if (currentTab.value === 'sharing' && fromFile('sharing')) return 'knowledge_sharing';
		if (currentTab.value === 'models' && fromFile('models')) return 'knowledge_models';
		return null;
	});
	const opened = ref<string[]>([]);
	watch(currentTab, tab => opened.value.includes(tab) || opened.value.push(tab), {immediate: true});
	const pageTitle = computed(() => (isNew ? t(isManaged.value ? 'new_title_managed' : 'new_title') : form.name || base.value?.name || ''));

	const form = reactive({
		name: '',
		description: '',
		scope: 'personal' as KnowledgeScope,
		team_id: '' as string,
		search_language: 'simple',
		view: emptyView() as ExternalView,
		models: {providers: [], upstream_providers: [], models: []} as ModelTargets,
	});
	const modelAccess = ref<ModelAccessResponse | null>(null);

	watch(
		() => form.scope,
		scope => {
			if (scope === 'team' && !form.team_id && scopes.value?.teams[0]) form.team_id = scopes.value.teams[0].id;
		}
	);

	function fillModels(value: ModelAccessResponse) {
		modelAccess.value = value;
		form.models = structuredClone(toRaw(value.targets));
	}

	const modelsChanged = () => !!modelAccess.value?.can_edit && JSON.stringify(form.models) !== JSON.stringify(modelAccess.value.targets);

	function fill(value: KnowledgeBaseResponse) {
		base.value = value;
		form.name = value.name;
		form.description = value.description ?? '';
		form.scope = value.scope;
		form.team_id = value.team_id ?? '';
		form.search_language = value.search_language || 'simple';
		if (value.view) form.view = structuredClone(toRaw(value.view));
	}

	const settingsForm = useSettingsForm({
		value: () => form,
		restore: saved => Object.assign(form, saved),
		canEdit: () => canEdit.value,
		savedKey: 'knowledge.editor.saved',
		errorKey: 'knowledge.editor.save_error',
		validate: () => {
			if (isNew && isManaged.value && !canCreateManaged.value) return 'knowledge.editor.managed_unavailable';
			if (!form.name.trim()) return 'knowledge.editor.name_required';
			if (
				!isManaged.value &&
				canAdminManage.value &&
				(!form.view.connection_id || !form.view.collection || !form.view.fields.text || !form.view.embedding.model_id)
			) {
				return 'knowledge.editor.source_required';
			}
			return null;
		},
		save: async () => {
			const models = !isNew && modelsChanged() ? toRaw(form.models) : null;
			if (fromFile('settings')) {
				if (models) fillModels(await saveModels());
				return;
			}
			const body = isManaged.value
				? {
						name: form.name.trim(),
						description: form.description.trim() || null,
						search_language: form.search_language,
						...(isNew ? {scope: form.scope, ...(form.scope === 'team' ? {team_id: form.team_id || null} : {})} : {}),
						...(models ? {model_access: models} : {}),
					}
				: {
						name: form.name.trim(),
						description: form.description.trim() || null,
						...(canAdminManage.value ? {view: form.view} : {}),
						...(models ? {model_access: models} : {}),
					};
			try {
				if (isNew) {
					const created = await createKnowledgeBase(body);
					fill(created);
					settingsForm.markSaved();
					await router.replace(`/settings/knowledge/${created.id}?tab=${created.mode === 'managed' ? 'documents' : 'sharing'}`);
				} else {
					fill(await updateKnowledgeBase(id, body));
					if (models) fillModels(await knowledgeModelAccess(id));
				}
			} catch (error: any) {
				throw new Error(ragErrorMessage(error, ''));
			}
		},
	});

	async function saveModels() {
		try {
			return await saveKnowledgeModelAccess(id, toRaw(form.models));
		} catch (error: any) {
			throw new Error(ragErrorMessage(error, ''));
		}
	}

	async function confirmModels() {
		try {
			fillModels(await saveModels());
			store.toast(store.getTranslation('knowledge.editor.saved'), {type: 'success'});
		} catch (error: any) {
			store.toast(store.getTranslation('knowledge.editor.save_error'), {type: 'error', description: error.message});
		}
	}

	async function remove() {
		try {
			await deleteKnowledgeBase(id);
			settingsForm.markSaved();
			deleteOpen.value = false;
			await router.push('/settings/knowledge');
		} catch (error: any) {
			store.toast(t('delete_error'), {type: 'error', description: ragErrorMessage(error, '')});
		}
	}

	onMounted(async () => {
		try {
			if (isNew) {
				scopes.value = await knowledgeScopes().catch(() => null);
				const wantsExternal = route.query.kind === 'external' || !managedScopes.value;
				createKind.value = wantsExternal && canCreateExternal.value ? 'external' : 'managed';
				if (scopeOptions.value[0]) form.scope = scopeOptions.value[0];
				if (form.scope === 'team' && scopes.value?.teams[0]) form.team_id = scopes.value.teams[0].id;
			} else {
				fill(await getKnowledgeBase(id));
				if (!route.query.tab && base.value?.mode === 'managed') currentTab.value = 'documents';
				if (canSeeModels.value) fillModels(await knowledgeModelAccess(id));
			}
		} catch {
			notFound.value = true;
		} finally {
			loading.value = false;
			settingsForm.markSaved();
		}
	});

	return (
		<SettingsPage
			title={pageTitle.value}
			description={t(isManaged.value ? 'description_managed' : 'description')}
			form={unref(settingsForm)}
			leadingSlot={() => (
				<ShadButton
					class='shrink-0'
					variant='ghost'
					size='icon'
					testID='knowledge-editor-back'
					onClick={() => {
						router.push('/settings/knowledge');
					}}
				>
					<ArrowLeft class='h-4 w-4' />
				</ShadButton>
			)}
			actionsSlot={
				!isNew && base.value?.can_manage && !fromFile('settings')
					? () => (
							<ShadButton
								variant='outline'
								testID='knowledge-delete'
								onClick={() => {
									deleteOpen.value = true;
								}}
							>
								<Trash2 class='h-4 w-4' />
								<Text class='shrink min-w-auto'>{store.getTranslation('common.delete')}</Text>
							</ShadButton>
						)
					: undefined
			}
		>
			<If
				when={loading.value}
				else={
					<If
						when={notFound.value}
						else={
							<>
								<ShadTabs
									class='mb-5 w-full'
									modelValue={currentTab.value}
									onUpdateModelValue={($value: any) => {
										currentTab.value = $value;
									}}
								>
									<ShadTabsList>
										<Each of={each(tabs.value)} key={tab => tab}>
											{tab => (
												<ShadTabsTrigger value={tab()} testID={`knowledge-tab-${tab()}`}>
													<Text class='shrink min-w-auto'>{t(`tabs.${tab()}`)}</Text>
												</ShadTabsTrigger>
											)}
										</Each>
									</ShadTabsList>
								</ShadTabs>
								<If when={fileHint.value}>
									<View class='block mb-5'>
										<SettingsConfigFileNotice hint={fileHint.value!} testID='knowledge-config-file' />
									</View>
								</If>
								<If when={!isNew && isManaged.value && currentTab.value === 'documents'}>
									<SettingsKnowledgeDocuments id={unref(id)} canEdit={canEdit.value} />
								</If>
								<View class='block space-y-4' classList={{hidden: !(currentTab.value === 'general')}}>
									<If when={isNew && managedScopes.value && canCreateExternal.value}>
										<View class='block space-y-2'>
											<ShadLabel>
												<Text class='shrink min-w-auto'>{t('kind_label')}</Text>
											</ShadLabel>
											<ShadSelect
												modelValue={createKind.value}
												onUpdateModelValue={($value: any) => {
													createKind.value = $value;
												}}
											>
												<ShadSelectTrigger testID='knowledge-kind'>
													<ShadSelectValue />
												</ShadSelectTrigger>
												<ShadSelectContent>
													<ShadSelectItem value='managed'>
														<Text>{t('kind_managed')}</Text>
													</ShadSelectItem>
													<ShadSelectItem value='external'>
														<Text>{t('kind_external')}</Text>
													</ShadSelectItem>
												</ShadSelectContent>
											</ShadSelect>
										</View>
									</If>
									<If when={isNew && isManaged.value && !canCreateManaged.value}>
										<View
											class='block rounded-md border border-border bg-muted px-3 py-2 text-sm text-muted-foreground'
											testID='knowledge-managed-unavailable'
											web={{element: 'p'}}
										>
											<Text>
												{t('managed_unavailable')}{' '}
												<If when={canAdminManage.value}>
													<NuxtLink class='text-primary underline' to='/settings/tools/knowledge' inline>
														<Text>{store.getTranslation('knowledge.source.to_setup')}</Text>
													</NuxtLink>
												</If>
											</Text>
										</View>
									</If>
									<View class='block space-y-2'>
										<ShadLabel for='knowledge-name'>
											<Text class='shrink min-w-auto'>{t('name')}</Text>
										</ShadLabel>
										<ShadInput
											id='knowledge-name'
											modelValue={form.name}
											onUpdateModelValue={($value: any) => {
												form.name = $value;
											}}
											maxlength='100'
											readonly={!canChange.value}
											testID='knowledge-name'
										/>
									</View>
									<View class='block space-y-2'>
										<ShadLabel for='knowledge-description'>
											<Text class='shrink min-w-auto'>{t('description_label')}</Text>
										</ShadLabel>
										<SettingsMarkdownField
											id='knowledge-description'
											modelValue={form.description}
											onUpdateModelValue={($value: any) => {
												form.description = $value;
											}}
											maxlength={2000}
											readonly={!canChange.value}
										/>
										<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
											{t('description_hint')}
										</Text>
									</View>
									<If when={isNew && isManaged.value && scopeOptions.value.length > 1}>
										<View class='block space-y-2'>
											<ShadLabel>
												<Text class='shrink min-w-auto'>{t('scope_label')}</Text>
											</ShadLabel>
											<ShadSelect
												modelValue={form.scope}
												onUpdateModelValue={($value: any) => {
													form.scope = $value;
												}}
											>
												<ShadSelectTrigger testID='knowledge-scope'>
													<ShadSelectValue />
												</ShadSelectTrigger>
												<ShadSelectContent>
													<Each of={each(scopeOptions.value)} key={option => option}>
														{option => (
															<ShadSelectItem value={option()}>
																<Text>{store.getTranslation(`knowledge.list.scope_${option()}`)}</Text>
															</ShadSelectItem>
														)}
													</Each>
												</ShadSelectContent>
											</ShadSelect>
										</View>
									</If>
									<If when={isNew && isManaged.value && form.scope === 'team' && (scopes.value?.teams.length ?? 0) > 0}>
										<View class='block space-y-2'>
											<ShadLabel>
												<Text class='shrink min-w-auto'>{t('team_label')}</Text>
											</ShadLabel>
											<ShadSelect
												modelValue={form.team_id}
												onUpdateModelValue={($value: any) => {
													form.team_id = $value;
												}}
											>
												<ShadSelectTrigger testID='knowledge-team'>
													<ShadSelectValue />
												</ShadSelectTrigger>
												<ShadSelectContent>
													<Each of={each(scopes.value?.teams ?? [])} key={team => team.id}>
														{team => (
															<ShadSelectItem value={team().id}>
																<Text>{team().name}</Text>
															</ShadSelectItem>
														)}
													</Each>
												</ShadSelectContent>
											</ShadSelect>
										</View>
									</If>
									<If when={isManaged.value}>
										<View class='block space-y-2'>
											<ShadLabel>
												<Text class='shrink min-w-auto'>{t('language_label')}</Text>
											</ShadLabel>
											<ShadSelect
												modelValue={form.search_language}
												onUpdateModelValue={($value: any) => {
													form.search_language = $value;
												}}
												disabled={!canChange.value}
											>
												<ShadSelectTrigger class='w-48' testID='knowledge-language'>
													<ShadSelectValue />
												</ShadSelectTrigger>
												<ShadSelectContent>
													<Each of={each(SEARCH_LANGUAGES)} key={lang => lang}>
														{lang => (
															<ShadSelectItem value={lang()}>
																<Text>{lang()}</Text>
															</ShadSelectItem>
														)}
													</Each>
												</ShadSelectContent>
											</ShadSelect>
											<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
												{t('language_hint')}
											</Text>
										</View>
									</If>
								</View>
								<If when={!isManaged.value && canView.value && opened.value.includes('source')}>
									<SettingsKnowledgeSourceForm
										modelValue={form.view}
										onUpdateModelValue={($value: any) => {
											form.view = $value;
										}}
										readonly={!canAdminManage.value || fromFile('settings')}
										classList={{hidden: !(currentTab.value === 'source')}}
									/>
								</If>
								<If when={!isNew && canShareTab.value && opened.value.includes('sharing')}>
									<SettingsKnowledgeSharing
										id={unref(id)}
										perRecord={!!form.view.access}
										managed={isManaged.value}
										classList={{hidden: !(currentTab.value === 'sharing')}}
									/>
								</If>
								<If when={!isNew && !isManaged.value && canView.value && opened.value.includes('access')}>
									<SettingsKnowledgeAccessLabels
										id={unref(id)}
										canManage={canAdminManage.value}
										classList={{hidden: !(currentTab.value === 'access')}}
									/>
								</If>
								<If when={!isNew && canSeeModels.value && currentTab.value === 'models'}>
									<SettingsKnowledgeModelAccess data={modelAccess.value} form={form} fromFile={fromFile('models')} onConfirm={confirmModels} />
								</If>
								<If when={!isNew && canSearch.value && currentTab.value === 'search'}>
									<SettingsKnowledgeTestSearch id={unref(id)} canSearchAs={canAdminManage.value} />
								</If>
							</>
						}
					>
						<Text class='py-12 text-center text-muted-foreground' web={{element: 'p'}}>
							{t('not_found')}
						</Text>
					</If>
				}
			>
				<SettingsDetailSkeleton tabs />
			</If>
			<ShadDialog
				open={deleteOpen.value}
				onUpdateOpen={($value: any) => {
					deleteOpen.value = $value;
				}}
			>
				<ShadDialogContent>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{t('delete_title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{t('delete_description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								deleteOpen.value = false;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton variant='destructive' testID='knowledge-delete-confirm' onClick={remove}>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.delete')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</SettingsPage>
	);
}
