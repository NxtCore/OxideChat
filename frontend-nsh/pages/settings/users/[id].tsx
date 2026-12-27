import {View, Text, Scroll} from 'nsh';
import {unref, each} from '../../../lib/vue';
import {WideScroll} from '../../../ui/html';
import SettingsPage from '../../../components/settings/SettingsPage';
import SettingsDetailSkeleton from '../../../components/settings/DetailSkeleton';
import SettingsUsersProfileTab from '../../../components/settings/users/ProfileTab';
import SettingsUsersRolesTab from '../../../components/settings/users/RolesTab';
import SettingsUsersTeamsTab from '../../../components/settings/users/TeamsTab';
import SettingsUsersModelsTab from '../../../components/settings/users/ModelsTab';
import SettingsUsersPresetsTab from '../../../components/settings/users/PresetsTab';
import SettingsUsersBudgetsTab from '../../../components/settings/users/BudgetsTab';
import SettingsUsersKeysTab from '../../../components/settings/users/KeysTab';
import {
	ShadButton,
	ShadTabs,
	ShadTabsList,
	ShadTabsTrigger,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadDialogFooter,
} from '../../../ui';
import {NuxtLink} from '../../../lib/nuxt';
import {ArrowLeft, BarChart2, Loader2, Trash2, User, UserCheck, UserX} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {AssignmentKind, AssignmentTarget} from '../../../../frontend/types/assignments';
import {ADMIN_ANALYTICS_VIEW} from '../../../../frontend/types/generated/permissions';
import type {UserOverviewResponse} from '../../../../frontend/types/users';
import {useRoute, useRouter} from '../../../lib/nuxt';
import {ref, reactive, computed, watch, onMounted} from '../../../lib/vue';
import {useAssignments} from '../../../composables/useAssignments';
import {useSettingsForm} from '../../../composables/useSettingsForm';
import {updateAdminUser, adminUserOverview, deleteAdminUser} from '../../../composables/api/users';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

type UserTab = (typeof TABS)[number];

export const meta: any = {titleKey: 'settings.tabs.admin_users', titleFallback: 'User Details'};

export default function PagesSettingsUsersId(props: ComponentProps) {
	const TABS = ['profile', 'roles', 'teams', 'models', 'presets', 'budgets', 'keys'] as const;

	const store = useMainStore();
	const route = useRoute();
	const router = useRouter();

	const t = (key: string) => store.getTranslation(`settings.user_detail.${key}`);

	const userId = route.params.id as string;
	const assignmentsPath = `/api/v1/admin/users/${userId}/assignments`;

	const overview = ref<UserOverviewResponse | null>(null);
	const loading = ref(true);
	const deleteOpen = ref(false);
	const deleting = ref(false);
	const disableOpen = ref(false);
	const togglingEnabled = ref(false);
	const form = reactive({email: '', username: ''});
	const {data: assignments, targets: assignmentTargets, stage, part: assignmentsPart} = useAssignments({path: assignmentsPath, saved: load});

	const queryTab = route.query.tab as UserTab | undefined;
	const currentTab = ref<UserTab>(queryTab && TABS.includes(queryTab) ? queryTab : 'profile');

	const isSelf = computed(() => userId === store.auth.user?.id);
	const tabs = computed(() => {
		const sections: Partial<Record<UserTab, unknown>> = {
			models: overview.value?.model_access,
			presets: overview.value?.presets,
			budgets: overview.value?.budgets,
			keys: overview.value?.keys,
		};
		return TABS.filter(tab => !(tab in sections) || sections[tab]);
	});

	const settingsForm = useSettingsForm({
		value: () => form,
		restore: saved => Object.assign(form, saved),
		savedKey: 'settings.admin_users.edit_success',
		errorKey: 'settings.admin_users.edit_error',
		canEdit: () => overview.value?.can_edit ?? false,
		save: async () => {
			await updateAdminUser(userId, {email: form.email, username: form.username});
			await load();
		},
	});

	settingsForm.register(assignmentsPart);

	const targetsOf = (kind: AssignmentKind) => assignmentTargets.value.filter(target => target.kind === kind);
	const canAssign = (kind: AssignmentKind) => assignments.value?.kinds.includes(kind) ?? false;

	async function load() {
		try {
			const loaded = await adminUserOverview(userId);
			const keepEdits = settingsForm.isDirty && !settingsForm.saving;
			overview.value = loaded;
			assignments.value = loaded.assignments;
			if (!tabs.value.includes(currentTab.value)) currentTab.value = 'profile';
			if (!keepEdits) {
				Object.assign(form, {email: loaded.profile.email, username: loaded.profile.username});
				settingsForm.markSaved();
			}
		} catch (e: any) {
			if (e?.status !== 404) store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			loading.value = false;
		}
	}

	function replaceKind(kind: AssignmentKind, targets: AssignmentTarget[]) {
		stage([...assignmentTargets.value.filter(target => target.kind !== kind), ...targets]);
	}

	async function setEnabled(enabled: boolean) {
		togglingEnabled.value = true;
		try {
			await updateAdminUser(userId, {enabled}, '/enabled');
			if (overview.value) overview.value.profile.disabled_at = enabled ? null : new Date().toISOString();
			store.toast(t(enabled ? 'enable_success' : 'disable_success'), {type: 'success'});
			disableOpen.value = false;
			await load();
		} catch (e: any) {
			store.toast(t(enabled ? 'enable_error' : 'disable_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			togglingEnabled.value = false;
		}
	}

	async function remove() {
		deleting.value = true;
		try {
			await deleteAdminUser(userId);
			store.toast(store.getTranslation('settings.admin_users.delete_success'), {type: 'success'});
			deleteOpen.value = false;
			await router.push('/settings/users');
		} catch (e: any) {
			store.toast(store.getTranslation('settings.admin_users.delete_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			deleting.value = false;
		}
	}

	watch(currentTab, tab => router.replace({query: tab === 'profile' ? {} : {tab}}));

	onMounted(load);

	return (
		<SettingsPage
			title={overview.value?.profile.username ?? t(loading.value ? 'loading' : 'not_found_title')}
			description={overview.value?.profile.email}
			form={unref(settingsForm)}
			leadingSlot={() => (
				<>
					<ShadButton
						class='shrink-0'
						variant='ghost'
						size='icon'
						accessibilityLabel={t('back')}
						testID='user-back'
						onClick={() => {
							router.push('/settings/users');
						}}
					>
						<ArrowLeft class='h-4 w-4' />
					</ShadButton>
					<View
						class='flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground'
						accessibilityElementsHidden
					>
						<If when={overview.value} else={<User class='h-5 w-5' />}>
							<Text class='shrink min-w-auto'>{overview.value.profile.username.slice(0, 2).toUpperCase()}</Text>
						</If>
					</View>
				</>
			)}
			actionsSlot={
				overview.value
					? () => (
							<>
								<If when={store.hasPermission(ADMIN_ANALYTICS_VIEW)}>
									<ShadButton asChild variant='outline'>
										<NuxtLink to={`/settings/analytics?user_id=${unref(userId)}`} testID='user-analytics'>
											<BarChart2 class='h-4 w-4' />
											<Text>{store.getTranslation('settings.admin_users.view_analytics')}</Text>
										</NuxtLink>
									</ShadButton>
								</If>
								<If when={overview.value.can_edit && !isSelf.value}>
									<If
										when={overview.value.profile.disabled_at}
										else={
											<ShadButton
												variant='outline'
												testID='user-disable'
												onClick={() => {
													disableOpen.value = true;
												}}
											>
												<UserX class='h-4 w-4' />
												<Text class='shrink min-w-auto'>{t('disable')}</Text>
											</ShadButton>
										}
									>
										<ShadButton
											variant='outline'
											disabled={togglingEnabled.value}
											testID='user-enable'
											onClick={() => {
												setEnabled(true);
											}}
										>
											<UserCheck class='h-4 w-4' />
											<Text class='shrink min-w-auto'>{t('enable')}</Text>
										</ShadButton>
									</If>
								</If>
								<If when={overview.value.can_edit && !isSelf.value}>
									<ShadButton
										variant='outline'
										testID='user-delete'
										onClick={() => {
											deleteOpen.value = true;
										}}
									>
										<Trash2 class='h-4 w-4' />
										<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_users.delete_user')}</Text>
									</ShadButton>
								</If>
							</>
						)
					: undefined
			}
		>
			<If
				when={loading.value}
				else={
					<If
						when={!overview.value}
						else={
							<>
								<ShadTabs
									class='mb-5 w-full'
									modelValue={currentTab.value}
									onUpdateModelValue={($value: any) => {
										currentTab.value = $value;
									}}
								>
									<WideScroll contentClass='block'>
										<ShadTabsList>
											<Each of={each(tabs.value)} key={tab => tab}>
												{tab => (
													<ShadTabsTrigger value={tab()} testID={`user-tab-${tab()}`}>
														<Text class='shrink min-w-auto'>{t(`tabs.${tab()}`)}</Text>
													</ShadTabsTrigger>
												)}
											</Each>
										</ShadTabsList>
									</WideScroll>
								</ShadTabs>
								<SettingsUsersProfileTab overview={overview.value} form={form} onChanged={load} classList={{hidden: !(currentTab.value === 'profile')}} />
								<SettingsUsersRolesTab
									overview={overview.value}
									targets={targetsOf('role')}
									editable={canAssign('role')}
									onReplace={targets => replaceKind('role', targets)}
									classList={{hidden: !(currentTab.value === 'roles')}}
								/>
								<SettingsUsersTeamsTab
									overview={overview.value}
									targets={targetsOf('team')}
									editable={canAssign('team')}
									active={currentTab.value === 'teams'}
									onReplace={targets => replaceKind('team', targets)}
									classList={{hidden: !(currentTab.value === 'teams')}}
								/>
								<If when={overview.value.model_access}>
									<SettingsUsersModelsTab access={overview.value.model_access} classList={{hidden: !(currentTab.value === 'models')}} />
								</If>
								<If when={overview.value.presets}>
									<SettingsUsersPresetsTab
										presets={overview.value.presets}
										userId={unref(userId)}
										teams={overview.value.teams}
										classList={{hidden: !(currentTab.value === 'presets')}}
									/>
								</If>
								<If when={overview.value.budgets}>
									<SettingsUsersBudgetsTab
										budgets={overview.value.budgets}
										teams={overview.value.teams}
										classList={{hidden: !(currentTab.value === 'budgets')}}
									/>
								</If>
								<If when={overview.value.keys}>
									<SettingsUsersKeysTab keys={overview.value.keys} classList={{hidden: !(currentTab.value === 'keys')}} />
								</If>
							</>
						}
					>
						<View class='flex items-center justify-center py-12 text-muted-foreground'>
							<Text class='shrink min-w-auto' testID='user-not-found' web={{element: 'p'}}>
								{t('not_found')}
							</Text>
						</View>
					</If>
				}
			>
				<SettingsDetailSkeleton tabs />
			</If>
			<ShadDialog
				open={disableOpen.value}
				onUpdateOpen={($value: any) => {
					disableOpen.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-[420px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{t('disable')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('settings.user_detail.disable_confirm', {username: overview.value?.profile.username ?? ''})}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								disableOpen.value = false;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton
							variant='destructive'
							disabled={togglingEnabled.value}
							testID='user-disable-confirm'
							onClick={() => {
								setEnabled(false);
							}}
						>
							<If when={togglingEnabled.value}>
								<Loader2 class='h-4 w-4 animate-spin' />
							</If>
							<Text class='shrink min-w-auto'>{t('disable')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
			<ShadDialog
				open={deleteOpen.value}
				onUpdateOpen={($value: any) => {
					deleteOpen.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-[420px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('settings.admin_users.delete_user')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('settings.admin_users.delete_confirm', {username: overview.value?.profile.username ?? ''})}</Text>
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
						<ShadButton variant='destructive' disabled={deleting.value} testID='user-delete-confirm' onClick={remove}>
							<If when={deleting.value}>
								<Loader2 class='h-4 w-4 animate-spin' />
							</If>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.delete')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</SettingsPage>
	);
}
