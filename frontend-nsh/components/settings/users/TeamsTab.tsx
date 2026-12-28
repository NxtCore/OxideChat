import {useEmit} from '../../../lib/vue';
import SettingsUsersSection from './Section';
import SettingsAssignmentPicker from '../AssignmentPicker';
import {useMainStore} from '../../../stores';
import type {AssignmentOption, AssignmentTarget} from '../../../../frontend/types/assignments';
import {ADMIN_TEAMS_VIEW} from '../../../../frontend/types/generated/permissions';
import type {UserOverviewResponse} from '../../../../frontend/types/users';
import {computed, ref, watch} from '../../../lib/vue';
import {adminTeams} from '../../../composables/api/teams';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsUsersTeamsTab(props: {overview: UserOverviewResponse; targets: AssignmentTarget[]; editable: boolean; active: boolean} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`settings.user_detail.${key}`);

	const canViewTeams = computed(() => store.hasPermission(ADMIN_TEAMS_VIEW));
	const options = ref<AssignmentOption[]>([]);
	let loaded = false;

	function inheritedHint(target: AssignmentTarget): string {
		const manager = props.overview.teams.find(member => member.id === target.id)?.managed_by;
		return manager ? store.getTranslation('settings.user_detail.teams_managed_hint', {provider: manager.name}) : t('teams_default_hint');
	}

	function describe(target: AssignmentOption): string {
		const team = props.overview.teams.find(member => member.id === target.id);
		return team ? t(`team_role.${team.role}`) : '';
	}

	watch(
		() => props.active,
		async active => {
			if (!active || loaded || !props.editable || !canViewTeams.value) return;
			loaded = true;
			const teams = [];
			for (let page = 1; ; page++) {
				const list = await adminTeams({page, size: 100});
				teams.push(...(list?.items ?? []));
				if (!list?.has_more) break;
			}
			options.value = teams.filter(team => !team.managed_by).map(team => ({kind: 'team' as const, id: team.id, label: team.name}));
		},
		{immediate: true}
	);

	return (
		<SettingsUsersSection
			classList={props.classList}
			title={t('teams_title')}
			to={canViewTeams.value ? '/settings/teams' : undefined}
			linkLabel={t('manage_teams')}
			testId='user-teams-section'
		>
			<SettingsAssignmentPicker
				modelValue={props.targets}
				options={options.value}
				kinds={['team']}
				disabled={!props.editable || !canViewTeams.value}
				description={t('teams_description')}
				describe={describe}
				inheritedHint={inheritedHint}
				note={t(props.editable ? 'teams_note' : 'readonly_note')}
				testId='user-teams'
				onUpdateModelValue={value => emit('replace', value)}
			/>
		</SettingsUsersSection>
	);
}
