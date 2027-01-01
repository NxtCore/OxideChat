import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import SettingsPage from '../../../components/settings/SettingsPage';
import SettingsListSkeleton from '../../../components/settings/ListSkeleton';
import {ShadButton, ShadTabs, ShadTabsList, ShadTabsTrigger} from '../../../ui';
import {NuxtLink} from '../../../lib/nuxt';
import SettingsConfigFileBadge from '../../../components/settings/ConfigFileBadge';
import {BookOpen, Plus} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {ADMIN_RAG_EDIT, ADMIN_RAG_VIEW} from '../../../../legacy/types/generated/permissions';
import type {KnowledgeBaseResponse} from '../../../../legacy/types/generated/KnowledgeBaseResponse';
import type {KnowledgeScopesResponse} from '../../../../legacy/types/generated/KnowledgeScopesResponse';
import {useKnowledgeStore} from '../../../stores/knowledgeStore';
import {useRouter} from '../../../lib/nuxt';
import {computed, ref, onMounted} from '../../../lib/vue';
import {knowledgeScopes} from '../../../composables/api/rag';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.knowledge', titleFallback: 'Knowledge'};

export default function PagesSettingsKnowledgeIndex(props: ComponentProps) {
	const store = useMainStore();
	const router = useRouter();
	const t = (key: string, params?: Record<string, string>) => store.getTranslation(`knowledge.list.${key}`, params);
	const canViewAll = computed(() => store.hasPermission(ADMIN_RAG_VIEW) || store.hasPermission(ADMIN_RAG_EDIT));
	const knowledgeStore = useKnowledgeStore();
	const scopes = ref<KnowledgeScopesResponse | null>(null);
	const failed = ref(false);
	const bases = computed(() => (knowledgeStore.loaded ? knowledgeStore.bases : failed.value ? [] : null));

	const canCreate = computed(() => {
		if (!scopes.value) return store.hasPermission(ADMIN_RAG_EDIT);
		const canManaged = scopes.value.managed_available && (scopes.value.personal || scopes.value.teams.length > 0 || scopes.value.installation);
		return scopes.value.external || canManaged;
	});

	const mineBases = computed(() => (bases.value ?? []).filter(base => base.owned));
	const sharedBases = computed(() => (bases.value ?? []).filter(base => base.usable && !base.owned));
	const activeTab = ref<'mine' | 'shared' | 'all'>(canViewAll.value ? 'all' : 'mine');

	const visibleBases = computed(() => {
		if (!bases.value) return [];
		if (activeTab.value === 'all') return bases.value;
		if (activeTab.value === 'mine') return mineBases.value;
		return sharedBases.value;
	});

	function subtitle(base: KnowledgeBaseResponse): string {
		if (base.description) return base.description;
		if (base.mode === 'managed') return t('documents_count', {count: String(base.document_count)});
		return base.connection ? `${base.connection.name} · ${base.view?.collection}` : '';
	}

	onMounted(async () => {
		const initialTab = activeTab.value;
		const [scopeResult] = await Promise.all([knowledgeScopes().catch(() => null), knowledgeStore.ensure()]);
		scopes.value = scopeResult;
		if (!knowledgeStore.loaded) {
			failed.value = true;
			store.toast(t('load_error'), {type: 'error'});
			return;
		}
		if (!canViewAll.value && activeTab.value === initialTab) {
			activeTab.value = mineBases.value.length > 0 ? 'mine' : sharedBases.value.length > 0 ? 'shared' : 'mine';
		}
	});

	return (
		<SettingsPage
			title={t('title')}
			description={t('description')}
			actionsSlot={
				canCreate.value
					? () => (
							<ShadButton
								testID='knowledge-create'
								onClick={() => {
									router.push('/settings/knowledge/new');
								}}
							>
								<Plus class='h-4 w-4' />
								<Text class='shrink min-w-auto'>{t('create')}</Text>
							</ShadButton>
						)
					: undefined
			}
		>
			<If when={bases.value !== null && bases.value.length > 0}>
				<ShadTabs
					class='mb-4 w-full'
					modelValue={activeTab.value}
					onUpdateModelValue={($value: any) => {
						activeTab.value = $value;
					}}
				>
					<ShadTabsList>
						<ShadTabsTrigger value='mine' testID='knowledge-list-tab-mine'>
							<Text class='shrink min-w-auto'>{t('tabs.mine')}</Text>
						</ShadTabsTrigger>
						<ShadTabsTrigger value='shared' testID='knowledge-list-tab-shared'>
							<Text class='shrink min-w-auto'>{t('tabs.shared')}</Text>
						</ShadTabsTrigger>
						<If when={canViewAll.value}>
							<ShadTabsTrigger value='all' testID='knowledge-list-tab-all'>
								<Text class='shrink min-w-auto'>{t('tabs.all')}</Text>
							</ShadTabsTrigger>
						</If>
					</ShadTabsList>
				</ShadTabs>
			</If>
			<If
				when={bases.value === null}
				else={
					<If
						when={visibleBases.value.length === 0}
						else={
							<View class='block space-y-2'>
								<Each of={each(visibleBases.value)} key={base => base.id}>
									{base => (
										<NuxtLink
											class='flex items-center gap-4 rounded-lg border border-border bg-card px-4 py-3 transition-colors hover:bg-accent/40'
											to={`/settings/knowledge/${base().id}`}
											testID={`knowledge-row-${base().name}`}
										>
											<View class='flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10'>
												<BookOpen class='h-5 w-5 text-primary' />
											</View>
											<View class='block min-w-0 flex-1'>
												<View class='flex flex-wrap items-center gap-2'>
													<Text class='shrink min-w-auto font-medium text-foreground' web={{element: 'p'}}>
														{base().name}
													</Text>
													<Text class='shrink min-w-auto rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground'>
														{t(base().mode === 'managed' ? 'mode_managed' : 'mode_external')}
													</Text>
													<If when={base().mode === 'managed'}>
														<Text class='shrink min-w-auto rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground'>
															{base().team_name || t(`scope_${base().scope}`)}
														</Text>
													</If>
													<If when={base().managed_by_config_file.includes('settings')}>
														<SettingsConfigFileBadge />
													</If>
												</View>
												<Text class='truncate text-sm text-muted-foreground' web={{element: 'p'}}>
													{subtitle(base())}
												</Text>
											</View>
										</NuxtLink>
									)}
								</Each>
							</View>
						}
					>
						<View class='flex flex-col items-center rounded-xl border border-dashed border-border px-6 py-12 text-center' testID='knowledge-empty'>
							<BookOpen class='mb-4 h-10 w-10 text-primary' />
							<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
								{t('empty_title')}
							</Text>
							<Text class='shrink mt-1 max-w-md text-sm text-muted-foreground' web={{element: 'p'}}>
								{t(canCreate.value ? 'empty_admin' : 'empty_user')}
							</Text>
						</View>
					</If>
				}
			>
				<SettingsListSkeleton />
			</If>
		</SettingsPage>
	);
}
