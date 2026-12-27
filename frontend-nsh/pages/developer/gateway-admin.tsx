import {Text} from 'nsh';
import {each} from '../../lib/vue';
import SettingsPage from '../../components/settings/SettingsPage';
import DeveloperAdminKeys from '../../components/developer/admin/Keys';
import DeveloperAdminTeams from '../../components/developer/admin/Teams';
import DeveloperAdminAudit from '../../components/developer/admin/Audit';
import DeveloperAdminEvents from '../../components/developer/admin/Events';
import {ShadTabs, ShadTabsList, ShadTabsTrigger} from '../../ui';
import {ADMIN_DEVELOPER_AUDIT_VIEW, ADMIN_DEVELOPER_VIEW} from '../../../frontend/types/generated/permissions';
import {useMainStore} from '../../stores';
import {computed, ref} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'developer.nav.gateway_admin', titleFallback: 'Gateway Controls'};

export default function PagesDeveloperGatewayAdmin(props: ComponentProps) {
	const store = useMainStore();

	const sections = [
		{id: 'keys', label: 'developer.admin.tabs.keys', permission: ADMIN_DEVELOPER_VIEW},
		{id: 'teams', label: 'developer.admin.tabs.teams', permission: ADMIN_DEVELOPER_VIEW},
		{id: 'audit', label: 'developer.admin.tabs.audit', permission: ADMIN_DEVELOPER_AUDIT_VIEW},
		{id: 'events', label: 'developer.admin.tabs.events', permission: ADMIN_DEVELOPER_VIEW},
	];

	const visibleSections = computed(() => sections.filter(section => store.hasPermission(section.permission)));
	const active = ref(visibleSections.value[0]?.id ?? 'keys');

	return (
		<SettingsPage class='!p-0' title={store.getTranslation('developer.admin.title')} description={store.getTranslation('developer.admin.description')}>
			<ShadTabs
				class='mb-6'
				modelValue={active.value}
				onUpdateModelValue={($value: any) => {
					active.value = $value;
				}}
			>
				<ShadTabsList>
					<Each of={each(visibleSections.value)} key={section => section.id}>
						{section => (
							<ShadTabsTrigger value={section().id}>
								<Text class='shrink min-w-auto'>{store.getTranslation(section().label)}</Text>
							</ShadTabsTrigger>
						)}
					</Each>
				</ShadTabsList>
			</ShadTabs>
			<If
				when={active.value === 'keys'}
				else={
					<If
						when={active.value === 'teams'}
						else={
							<If
								when={active.value === 'audit'}
								else={
									<If when={active.value === 'events'}>
										<DeveloperAdminEvents />
									</If>
								}
							>
								<DeveloperAdminAudit />
							</If>
						}
					>
						<DeveloperAdminTeams />
					</If>
				}
			>
				<DeveloperAdminKeys />
			</If>
		</SettingsPage>
	);
}
