import {View, Text} from 'nsh';
import {attributes} from '../../../lib/page-parts';
import {cx} from '../../../lib/utils';
import {useEmit, each} from '../../../lib/vue';
import SettingsUsersSection from './Section';
import SettingsAssignmentPicker from '../AssignmentPicker';
import {Shield} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {AssignmentOption, AssignmentTarget} from '../../../../frontend/types/assignments';
import {ADMIN_ROLES_VIEW} from '../../../../frontend/types/generated/permissions';
import type {UserOverviewResponse} from '../../../../frontend/types/users';
import {computed} from '../../../lib/vue';
import {groupPermissions} from '../../../../frontend/utils/permissions';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsUsersRolesTab(props: {overview: UserOverviewResponse; targets: AssignmentTarget[]; editable: boolean} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const t = (key: string, args?: Record<string, string>) => store.getTranslation(`settings.user_detail.${key}`, args);

	const isSelf = computed(() => props.overview.profile.id === store.auth.user?.id);
	const options = computed<AssignmentOption[]>(() => store.roles.map(role => ({kind: 'role', id: role.id, label: role.name})));
	const groups = computed(() => groupPermissions(props.overview.permissions));

	function describe(target: AssignmentOption): string {
		const role = props.overview.roles.find(held => held.id === target.id);
		return role ? store.getTranslation('roles.permission_count', {count: role.permissions.length}) : '';
	}

	return (
		<View class='shrink min-w-auto block space-y-8' classList={props.classList}>
			<SettingsUsersSection title={t('roles_title')} testId='user-roles-section'>
				<SettingsAssignmentPicker
					modelValue={props.targets}
					options={options.value}
					kinds={['role']}
					disabled={!props.editable}
					description={t('roles_description')}
					describe={describe}
					emptyTitle={t('roles_empty')}
					emptyHint={t('roles_empty_hint')}
					note={t(isSelf.value ? 'roles_self_note' : props.editable ? 'roles_note' : 'readonly_note')}
					testId='user-roles'
					onUpdateModelValue={value => emit('replace', value)}
				/>
			</SettingsUsersSection>
			<SettingsUsersSection
				title={t('permissions_title')}
				description={t('permissions_description')}
				to={store.hasPermission(ADMIN_ROLES_VIEW) ? '/settings/roles' : undefined}
				linkLabel={t('manage_roles')}
				emptyTitle={props.overview.permissions.length ? undefined : t('permissions_empty')}
				emptyHint={t('permissions_empty_hint')}
				testId='user-permissions'
			>
				<View class='block space-y-4'>
					<Each of={each(groups.value)} key={group => group.id}>
						{group => (
							<View class='block space-y-1.5' testID={`user-permission-group-${group().id}`}>
								<Text class={cx('text-xs font-medium tracking-wide text-muted-foreground uppercase')} web={{element: 'p'}}>
									{store.getTranslation(`roles.group.${group().id}`)}
								</Text>
								<View class='block rounded-lg border border-border bg-card' web={{element: 'ul'}}>
									<Each of={each(group().permissions)} key={permission => permission.name}>
										{permission => (
											<View
												class='border-b border-border last:border-b-0 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-2.5'
												testID='user-permission'
												{...attributes({'data-permission': permission().name})}
												web={{element: 'li'}}
											>
												<View class='block min-w-0 flex-1 basis-56'>
													<Text class='block text-sm text-foreground'>{store.getTranslation(`roles.permission.${permission().name}`)}</Text>
													<Text class='block font-mono text-xs text-muted-foreground' {...attributes({'data-allow-key': ''})}>
														{permission().name}
													</Text>
												</View>
												<View class='shrink min-w-auto flex flex-wrap gap-1.5'>
													<Each of={each(permission().sources)} key={source => source.role}>
														{source => (
															<View
																class='shrink min-w-auto inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground'
																testID='user-permission-source'
															>
																<Shield class='h-3 w-3' />
																<Text class='shrink min-w-auto text-foreground'>{source().role}</Text>
																<If when={source().through !== permission().name}>
																	<Text class='shrink min-w-auto' {...attributes({'data-allow-key': ''})}>
																		{t('via', {permission: source().through})}
																	</Text>
																</If>
															</View>
														)}
													</Each>
												</View>
											</View>
										)}
									</Each>
								</View>
							</View>
						)}
					</Each>
				</View>
			</SettingsUsersSection>
		</View>
	);
}
