import {View, Text, Scroll} from 'nsh';
import {attributes} from '../../lib/page-parts';
import {cx} from '../../lib/utils';
import {each} from '../../lib/vue';
import {HtmlLabel} from '../../ui/html';
import SettingsPage from '../../components/settings/SettingsPage';
import SettingsListSkeleton from '../../components/settings/ListSkeleton';
import ConfigFileBadge from '../../components/settings/ConfigFileBadge';
import {
	ShadButton,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadLabel,
	ShadInput,
	ShadCheckbox,
	ShadDialogFooter,
} from '../../ui';
import {Eye, Loader2, Lock, Pencil, Plus, ShieldCheck, Trash2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {ADMIN_ROLES_EDIT} from '../../../legacy/types/generated/permissions';
import type {PermissionResponse} from '../../../legacy/types/generated/PermissionResponse';
import type {RoleResponse} from '../../../legacy/types/generated/RoleResponse';
import type {SaveRoleRequest} from '../../../legacy/types/generated/SaveRoleRequest';
import {useNuxtApp} from '../../lib/nuxt';
import {ref, reactive, computed, onMounted} from '../../lib/vue';
import {groupPermissions} from '../../../legacy/utils/permissions';
import {errorMessage} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.roles', titleFallback: 'Roles'};

export default function PagesSettingsRoles(props: ComponentProps) {
	const store = useMainStore();
	const {$customFetch} = useNuxtApp();

	const t = (key: string) => store.getTranslation(`roles.${key}`);

	const roles = ref<RoleResponse[]>([]);
	const permissions = ref<PermissionResponse[]>([]);
	const loading = ref(true);
	const saving = ref(false);
	const editorOpen = ref(false);
	const editing = ref<RoleResponse | null>(null);
	const deleting = ref<RoleResponse | null>(null);
	const form = reactive<SaveRoleRequest>({name: '', permissions: []});

	const canEdit = computed(() => store.hasPermission(ADMIN_ROLES_EDIT));
	const editorReadonly = computed(() => !!editing.value && !isEditable(editing.value));
	const editorHint = computed(() => {
		if (editing.value?.managed_by_config_file) return store.getTranslation('settings.config_file.role_hint');
		if (editing.value?.is_builtin) return t('builtin_hint');
		return t('not_held_hint');
	});

	const groups = computed(() => groupPermissions(permissions.value).map(group => ({id: group.id, permissions: group.permissions.map(permission => permission.name)})));

	function isEditable(role: RoleResponse): boolean {
		return canEdit.value && !role.managed_by_config_file && role.permissions.every(permission => store.hasPermission(permission));
	}

	function covers(wildcard: string, permission: string): boolean {
		return wildcard !== permission && wildcard.endsWith('.*') && permission.startsWith(wildcard.slice(0, -1));
	}

	function impliedBy(permission: string): boolean {
		return form.permissions.some(selected => covers(selected, permission));
	}

	function toggle(permission: string, checked: boolean) {
		const others = form.permissions.filter(selected => selected !== permission && !(checked && covers(permission, selected)));
		form.permissions = checked ? [...others, permission] : others;
	}

	function openEditor(role: RoleResponse | null) {
		editing.value = role;
		form.name = role?.name ?? '';
		form.permissions = [...(role?.permissions ?? [])];
		editorOpen.value = true;
	}

	function closeEditor() {
		editorOpen.value = false;
		editing.value = null;
	}

	async function load() {
		loading.value = true;
		try {
			[roles.value, permissions.value] = await Promise.all([
				$customFetch<RoleResponse[]>('/api/v1/admin/roles'),
				$customFetch<PermissionResponse[]>('/api/v1/admin/permissions'),
			]);
		} catch (e: any) {
			store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			loading.value = false;
		}
	}

	async function save() {
		saving.value = true;
		try {
			const body: SaveRoleRequest = {name: form.name.trim(), permissions: form.permissions};
			const role = editing.value
				? await $customFetch<RoleResponse>(`/api/v1/admin/roles/${editing.value.id}`, {method: 'PUT', body})
				: await $customFetch<RoleResponse>('/api/v1/admin/roles', {method: 'POST', body});
			roles.value = editing.value ? roles.value.map(row => (row.id === role.id ? role : row)) : [...roles.value, role];
			store.toast(t('saved'), {type: 'success'});
			closeEditor();
			store.setRoles(roles.value);
		} catch (e: any) {
			store.toast(t('save_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			saving.value = false;
		}
	}

	async function remove() {
		const role = deleting.value;
		if (!role) return;
		saving.value = true;
		try {
			await $customFetch(`/api/v1/admin/roles/${role.id}`, {method: 'DELETE'});
			roles.value = roles.value.filter(row => row.id !== role.id);
			store.toast(t('deleted'), {type: 'success'});
			deleting.value = null;
			store.setRoles(roles.value);
		} catch (e: any) {
			store.toast(t('delete_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			saving.value = false;
		}
	}

	onMounted(load);

	return (
		<SettingsPage
			title={t('title')}
			description={t('description')}
			actionsSlot={() => (
				<If when={canEdit.value}>
					<ShadButton
						class='gap-2'
						size='sm'
						testID='role-create'
						onClick={() => {
							openEditor(null);
						}}
					>
						<Plus class='h-4 w-4' />
						<Text class='shrink min-w-auto'>{t('create')}</Text>
					</ShadButton>
				</If>
			)}
		>
			<If
				when={loading.value}
				else={
					<If
						when={roles.value.length === 0}
						else={
							<View class='block rounded-lg border border-border bg-card'>
								<Each of={each(roles.value)} key={role => role.id}>
									{role => (
										<View
											class='border-b border-border last:border-b-0 flex items-center gap-4 px-4 py-3'
											testID='role-row'
											{...attributes({'data-role-name': role().name})}
										>
											<View class='flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10'>
												<If when={role().is_builtin} else={<ShieldCheck class='h-4 w-4 text-primary' />}>
													<Lock class='h-4 w-4 text-primary' />
												</If>
											</View>
											<View class='block min-w-0 flex-1'>
												<View class='flex flex-wrap items-center gap-2'>
													<Text class='shrink min-w-auto font-medium text-foreground'>{role().name}</Text>
													<If when={role().is_builtin}>
														<Text class='shrink min-w-auto rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground'>{t('builtin')}</Text>
													</If>
													<If when={role().managed_by_config_file}>
														<ConfigFileBadge />
													</If>
												</View>
												<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
													{store.getTranslation('roles.permission_count', {count: role().permissions.length})}
													{' · '}
													{store.getTranslation('roles.user_count', {count: role().user_count})}
												</Text>
											</View>
											<ShadButton
												class='h-8 w-8'
												variant='ghost'
												size='icon'
												testID='role-edit'
												accessibilityLabel={isEditable(role()) ? t('edit') : t('view')}
												onClick={() => {
													openEditor(role());
												}}
											>
												<If when={isEditable(role())} else={<Eye class='h-4 w-4' />}>
													<Pencil class='h-4 w-4' />
												</If>
											</ShadButton>
											<If when={isEditable(role()) && !role().is_builtin}>
												<ShadButton
													class='h-8 w-8 text-destructive'
													variant='ghost'
													size='icon'
													testID='role-delete'
													accessibilityLabel={t('delete')}
													onClick={() => {
														deleting.value = role();
													}}
												>
													<Trash2 class='h-4 w-4' />
												</ShadButton>
											</If>
										</View>
									)}
								</Each>
							</View>
						}
					>
						<Text class='py-12 text-center text-sm text-muted-foreground'>{t('empty')}</Text>
					</If>
				}
			>
				<SettingsListSkeleton divided rows={3} />
			</If>
			<ShadDialog open={editorOpen.value} onUpdateOpen={open => !open && closeEditor()}>
				<ShadDialogContent class='flex max-h-[85vh] flex-col sm:max-w-[640px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{editing.value ? (editorReadonly.value ? t('view') : t('edit')) : t('create')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{editorHint.value}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<View class='block space-y-2'>
						<ShadLabel for='role-name'>
							<Text class='shrink min-w-auto'>{t('name')}</Text>
						</ShadLabel>
						<ShadInput
							id='role-name'
							modelValue={form.name}
							onUpdateModelValue={($value: any) => {
								form.name = $value;
							}}
							testID='role-name'
							maxlength='50'
							disabled={editorReadonly.value || !!editing.value?.is_builtin}
						/>
					</View>
					<Scroll keyboardShouldPersistTaps='handled' class='min-h-0 flex-1' contentClass='block space-y-4 pr-1'>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{t('permissions')}</Text>
						</ShadLabel>
						<Each of={each(groups.value)} key={group => group.id}>
							{group => (
								<View class='block space-y-1' testID={`role-group-${group().id}`}>
									<Text class={cx('text-xs font-medium tracking-wide text-muted-foreground uppercase')} web={{element: 'p'}}>
										{store.getTranslation(`roles.group.${group().id}`)}
									</Text>
									<Each of={each(group().permissions)} key={permission => permission}>
										{permission => (
											<HtmlLabel class='flex items-start gap-3 rounded-md px-2 py-1.5 hover:bg-accent/50'>
												<ShadCheckbox
													class='mt-0.5'
													testID={`role-permission-${permission()}`}
													modelValue={form.permissions.includes(permission()) || impliedBy(permission())}
													disabled={editorReadonly.value || impliedBy(permission()) || !store.hasPermission(permission())}
													onUpdateModelValue={checked => toggle(permission(), Boolean(checked))}
												/>
												<View class='shrink block min-w-0'>
													<Text class='block text-sm text-foreground'>{store.getTranslation(`roles.permission.${permission()}`)}</Text>
													<Text class='block font-mono text-xs text-muted-foreground' {...attributes({'data-allow-key': ''})}>
														{permission()}
													</Text>
												</View>
											</HtmlLabel>
										)}
									</Each>
								</View>
							)}
						</Each>
					</Scroll>
					<ShadDialogFooter>
						<ShadButton variant='outline' onClick={closeEditor}>
							<Text class='shrink min-w-auto'>{store.getTranslation(editorReadonly.value ? 'common.close' : 'common.cancel')}</Text>
						</ShadButton>
						<If when={!editorReadonly.value}>
							<ShadButton testID='role-save' disabled={saving.value || !form.name.trim()} onClick={save}>
								<If when={saving.value}>
									<Loader2 class='h-4 w-4 animate-spin' />
								</If>
								<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
							</ShadButton>
						</If>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
			<ShadDialog open={!!deleting.value} onUpdateOpen={open => !open && (deleting.value = null)}>
				<ShadDialogContent class='sm:max-w-[480px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{t('delete')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('roles.delete_confirm', {name: deleting.value?.name ?? '', count: deleting.value?.user_count ?? 0})}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								deleting.value = null;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton variant='destructive' testID='role-delete-confirm' disabled={saving.value} onClick={remove}>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.delete')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</SettingsPage>
	);
}
