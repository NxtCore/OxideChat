import {View, Text} from 'nsh';
import {each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import SettingsPage from '../../../components/settings/SettingsPage';
import SettingsListSkeleton from '../../../components/settings/ListSkeleton';
import AppPagination from '../../../components/AppPagination';
import {
	ShadButton,
	ShadInput,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadLabel,
	ShadDialogFooter,
} from '../../../ui';
import {NuxtLink} from '../../../lib/nuxt';
import {ADMIN_USERS_EDIT} from '../../../../frontend/types/generated/permissions';
import {ref, reactive, computed, watch, onMounted} from '../../../lib/vue';
import {Users, Plus, Trash2, Loader2, BarChart2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {TeamList, UserListResponse} from '../../../../frontend/types/chat';
import {useRouter} from '../../../lib/nuxt';
import {adminUsers, createAdminUser, deleteAdminUser} from '../../../composables/api/users';
import {adminTeams} from '../../../composables/api/teams';
import {formatDate} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.admin_users', titleFallback: 'Users'};

export default function PagesSettingsUsersIndex(props: ComponentProps) {
	const store = useMainStore();
	const router = useRouter();

	const users = ref<UserListResponse[]>([]);
	const hasMore = ref(false);
	const page = ref(1);
	const searchRaw = ref('');
	const search = ref('');
	const roleFilter = ref(null);
	const teamFilter = ref(null);
	const loading = ref(false);
	const saving = ref(false);

	const createOpen = ref(false);
	const deleteOpen = ref(false);
	const selectedUser = ref<UserListResponse | null>(null);
	const teams = ref<TeamList[]>([]);

	const defaultTeamIds = computed(() => teams.value.filter(t => t.is_default).map(t => t.id));
	function ensureDefaultTeams(ids: string[]) {
		for (const id of defaultTeamIds.value) {
			if (!ids.includes(id)) ids.push(id);
		}
	}

	const createForm = reactive({email: '', username: '', password: '', roles: [] as string[], team_ids: [] as string[]});

	watch(
		() => createForm.team_ids,
		() => ensureDefaultTeams(createForm.team_ids)
	);

	const availableRoles = computed(() => store.roles);
	const availableTeams = computed(() => teams.value);

	let searchTimer: ReturnType<typeof setTimeout> | null = null;
	watch(searchRaw, val => {
		if (searchTimer) clearTimeout(searchTimer);
		searchTimer = setTimeout(() => {
			search.value = val;
			page.value = 1;
		}, 300);
	});

	watch([search, roleFilter, teamFilter, page], () => loadUsers());

	let usersRequest = 0;
	async function loadUsers() {
		const request = ++usersRequest;
		loading.value = true;
		try {
			const params: Record<string, string | number> = {page: page.value};
			if (search.value) params.search = search.value;
			if (roleFilter.value) params.role = roleFilter.value;
			if (teamFilter.value) params.team_id = teamFilter.value;

			const result = await adminUsers(params);
			if (request !== usersRequest) return;
			users.value = result.items ?? [];
			hasMore.value = result.has_more ?? false;
		} catch (e: any) {
			const errorMessage = e?.data?.errors?.[0]?.message || e?.message || '';
			store.toast(store.getTranslation('settings.admin_users.load_error'), {type: 'error', description: errorMessage});
		} finally {
			if (request === usersRequest) loading.value = false;
		}
	}

	async function loadTeams() {
		try {
			const result = await adminTeams({size: 100});
			teams.value = result.items ?? [];
		} catch (e: any) {
			const errorMessage = e?.data?.errors?.[0]?.message || e?.message || '';
			store.toast(store.getTranslation('settings.teams.load_error'), {type: 'error', description: errorMessage});
		}
	}

	function openCreateDialog() {
		createForm.email = '';
		createForm.username = '';
		createForm.password = '';
		createForm.roles = ['user'];
		createForm.team_ids = teams.value.filter(team => team.is_default).map(team => team.id);
		createOpen.value = true;
	}

	function openDeleteDialog(u: UserListResponse) {
		selectedUser.value = u;
		deleteOpen.value = true;
	}

	async function submitCreate() {
		saving.value = true;
		try {
			await createAdminUser({
				email: createForm.email,
				username: createForm.username,
				password: createForm.password,
				roles: createForm.roles,
				team_ids: createForm.team_ids,
			});
			store.toast(store.getTranslation('settings.admin_users.create_success'), {type: 'success'});
			createOpen.value = false;
			await loadUsers();
		} catch (e: any) {
			const errorMessage = e?.data?.errors?.[0]?.message || e?.message || '';
			store.toast(store.getTranslation('settings.admin_users.create_error'), {type: 'error', description: errorMessage});
		} finally {
			saving.value = false;
		}
	}

	async function submitDelete() {
		if (!selectedUser.value) return;
		saving.value = true;
		try {
			await deleteAdminUser(selectedUser.value.id);
			store.toast(store.getTranslation('settings.admin_users.delete_success'), {type: 'success'});
			deleteOpen.value = false;
			await loadUsers();
		} catch (e: any) {
			const errorMessage = e?.data?.errors?.[0]?.message || e?.message || '';
			store.toast(store.getTranslation('settings.admin_users.delete_error'), {type: 'error', description: errorMessage});
		} finally {
			saving.value = false;
		}
	}

	onMounted(() => Promise.all([loadTeams(), loadUsers()]));

	return (
		<SettingsPage
			title={store.getTranslation('settings.tabs.admin_users')}
			description={store.getTranslation('settings.admin_users.description')}
			actionsSlot={() => (
				<If when={store.hasPermission(ADMIN_USERS_EDIT)}>
					<ShadButton class='gap-2' variant='default' size='sm' onClick={openCreateDialog}>
						<Plus class='h-4 w-4' />
						<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_users.create_user')}</Text>
					</ShadButton>
				</If>
			)}
		>
			<View class='flex flex-wrap gap-2 mb-4'>
				<ShadInput
					class='min-w-full flex-1 sm:min-w-0'
					modelValue={searchRaw.value}
					onUpdateModelValue={($value: any) => {
						searchRaw.value = $value;
					}}
					type='text'
					placeholder={store.getTranslation('settings.admin_users.search_placeholder')}
				/>
				<ShadSelect
					modelValue={roleFilter.value}
					onUpdateModelValue={($value: any) => {
						roleFilter.value = $value;
					}}
					clearable
				>
					<ShadSelectTrigger class='w-36'>
						<ShadSelectValue placeholder={store.getTranslation('settings.admin_users.filter_role')} />
					</ShadSelectTrigger>
					<ShadSelectContent>
						<Each of={each(availableRoles.value)} key={role => role.id}>
							{role => (
								<ShadSelectItem value={role().name}>
									<Text>{role().name}</Text>
								</ShadSelectItem>
							)}
						</Each>
					</ShadSelectContent>
				</ShadSelect>
				<ShadSelect
					modelValue={teamFilter.value}
					onUpdateModelValue={($value: any) => {
						teamFilter.value = $value;
					}}
					clearable
				>
					<ShadSelectTrigger class='w-44'>
						<ShadSelectValue placeholder={store.getTranslation('settings.admin_users.filter_team')} />
					</ShadSelectTrigger>
					<ShadSelectContent>
						<Each of={each(availableTeams.value)} key={team => team.id}>
							{team => (
								<ShadSelectItem value={team().id}>
									<Text>{team().name}</Text>
								</ShadSelectItem>
							)}
						</Each>
					</ShadSelectContent>
				</ShadSelect>
			</View>
			<If
				when={loading.value}
				else={
					<If
						when={users.value.length === 0}
						else={
							<View class='block space-y-2'>
								<Each of={each(users.value)} key={user => user.id}>
									{user => (
										<View
											class='rounded-lg border border-border bg-card flex items-center gap-4 pr-4 transition-all hover:border-primary/50 hover:bg-accent/10'
											testID='user-row'
										>
											<NuxtLink
												class='flex-1 min-w-0 rounded-lg py-3 pl-4 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'
												to={`/settings/users/${user().id}`}
												testID='user-row-link'
											>
												<View class='flex items-center gap-2 flex-wrap'>
													<Text class='shrink min-w-auto font-medium text-foreground'>{user().username}</Text>
													<If when={user().disabled_at}>
														<View
															class='shrink min-w-auto inline-flex items-center rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive'
															testID='user-row-disabled'
														>
															<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_users.disabled')}</Text>
														</View>
													</If>
													<Each of={each(user().roles)} key={role => role}>
														{role => (
															<View
																class={cx(
																	'shrink min-w-auto inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
																	role() === 'admin' ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
																)}
															>
																<Text class='shrink min-w-auto'>{role()}</Text>
															</View>
														)}
													</Each>
													<Each of={each(user().teams)} key={team => team.id}>
														{team => (
															<View class='shrink min-w-auto inline-flex items-center rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground'>
																<Text class='shrink min-w-auto'>{team().name}</Text>
															</View>
														)}
													</Each>
												</View>
												<View class='flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5 text-sm text-muted-foreground'>
													<Text class='shrink min-w-0 truncate'>{user().email}</Text>
													<Text class='shrink min-w-auto hidden text-border sm:inline'>{'·'}</Text>
													<Text class='shrink min-w-auto'>{user().auth_method}</Text>
													<Text class='shrink min-w-auto hidden text-border sm:inline'>{'·'}</Text>
													<Text class='shrink min-w-auto'>{formatDate(user().created_at)}</Text>
												</View>
											</NuxtLink>
											<View class='min-w-auto flex items-center gap-2 shrink-0'>
												<ShadButton
													variant='outline'
													size='sm'
													accessibilityHint={store.getTranslation('settings.admin_users.view_analytics')}
													onClick={() => {
														router.push(`/settings/analytics?user_id=${user().id}`);
													}}
												>
													<BarChart2 class='h-4 w-4' />
												</ShadButton>
												<ShadButton
													class='text-destructive hover:text-destructive'
													variant='outline'
													size='sm'
													disabled={user().id === store.auth.user?.id || !store.hasPermission(ADMIN_USERS_EDIT)}
													accessibilityHint={
														user().id === store.auth.user?.id ? store.getTranslation('settings.admin_users.cannot_modify_self') : ''
													}
													onClick={() => {
														openDeleteDialog(user());
													}}
												>
													<Trash2 class='h-4 w-4' />
												</ShadButton>
											</View>
										</View>
									)}
								</Each>
							</View>
						}
					>
						<View class='flex items-center justify-center py-12 text-muted-foreground'>
							<View class='shrink min-w-auto block text-center'>
								<Text>
									<Users class='h-12 w-12 mx-auto mb-4 opacity-50' />
								</Text>
								<Text web={{element: 'p'}}>{store.getTranslation('settings.admin_users.no_users')}</Text>
							</View>
						</View>
					</If>
				}
			>
				<SettingsListSkeleton icon={false} rows={5} />
			</If>
			<AppPagination
				modelValue={page.value}
				onUpdateModelValue={($value: any) => {
					page.value = $value;
				}}
				hasMore={hasMore.value}
			/>
			<ShadDialog
				open={createOpen.value}
				onUpdateOpen={($value: any) => {
					createOpen.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-[480px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('settings.admin_users.create_user')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('settings.admin_users.create_user_description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<View class='block space-y-4 py-2'>
						<View class='block space-y-2'>
							<ShadLabel for='create-email'>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_users.field_email')}</Text>
							</ShadLabel>
							<ShadInput
								id='create-email'
								modelValue={createForm.email}
								onUpdateModelValue={($value: any) => {
									createForm.email = $value;
								}}
								type='email'
							/>
						</View>
						<View class='block space-y-2'>
							<ShadLabel for='create-username'>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_users.field_username')}</Text>
							</ShadLabel>
							<ShadInput
								id='create-username'
								modelValue={createForm.username}
								onUpdateModelValue={($value: any) => {
									createForm.username = $value;
								}}
								type='text'
							/>
						</View>
						<View class='block space-y-2'>
							<ShadLabel for='create-password'>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_users.field_password')}</Text>
							</ShadLabel>
							<ShadInput
								id='create-password'
								modelValue={createForm.password}
								onUpdateModelValue={($value: any) => {
									createForm.password = $value;
								}}
								type='password'
							/>
						</View>
						<View class='block space-y-2'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_users.field_roles')}</Text>
							</ShadLabel>
							<ShadSelect
								modelValue={createForm.roles}
								onUpdateModelValue={($value: any) => {
									createForm.roles = $value;
								}}
								multiple
								clearable
							>
								<ShadSelectTrigger class='w-full'>
									<ShadSelectValue placeholder={store.getTranslation('settings.admin_users.select_roles')} />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<Each of={each(availableRoles.value)} key={role => role.id}>
										{role => (
											<ShadSelectItem value={role().name}>
												<Text>{role().name}</Text>
											</ShadSelectItem>
										)}
									</Each>
								</ShadSelectContent>
							</ShadSelect>
						</View>
						<View class='block space-y-2'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.admin_users.field_teams')}</Text>
							</ShadLabel>
							<ShadSelect
								modelValue={createForm.team_ids}
								onUpdateModelValue={($value: any) => {
									createForm.team_ids = $value;
								}}
								multiple
							>
								<ShadSelectTrigger class='w-full'>
									<ShadSelectValue placeholder={store.getTranslation('settings.admin_users.select_teams')} />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<Each of={each(availableTeams.value)} key={team => team.id}>
										{team => (
											<ShadSelectItem value={team().id} disabled={team().is_default || !!team().managed_by}>
												<Text>{team().name}</Text>
											</ShadSelectItem>
										)}
									</Each>
								</ShadSelectContent>
							</ShadSelect>
						</View>
					</View>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								createOpen.value = false;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton onClick={submitCreate} disabled={saving.value}>
							<If when={saving.value}>
								<Loader2 class='h-4 w-4 animate-spin' />
							</If>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.create')}</Text>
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
							<Text>{store.getTranslation('settings.admin_users.delete_confirm').replace('{username}', selectedUser.value?.username ?? '')}</Text>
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
						<ShadButton variant='destructive' onClick={submitDelete} disabled={saving.value}>
							<If when={saving.value}>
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
