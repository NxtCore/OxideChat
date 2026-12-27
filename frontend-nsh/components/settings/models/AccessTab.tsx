import {View, Text} from 'nsh';
import {unref} from '../../../lib/vue';
import SettingsAssignmentPicker from '../AssignmentPicker';
import {ShadSkeleton} from '../../../ui';
import {useMainStore} from '../../../stores';
import type {AssignmentOption} from '../../../../frontend/types/assignments';
import {ADMIN_TEAMS_EDIT} from '../../../../frontend/types/generated/permissions';
import {useAssignments} from '../../../composables/useAssignments';
import {ref, watch} from '../../../lib/vue';
import {adminTeams} from '../../../composables/api/teams';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsModelsAccessTab(props: {modelId: string; active: boolean} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string) => store.getTranslation(`settings.models.editor.${key}`);
	const {data, targets, load, stage} = useAssignments();
	const teams = ref<AssignmentOption[]>([]);
	const path = `/api/v1/admin/models/${props.modelId}/assignments`;

	async function loadTeams() {
		const options: AssignmentOption[] = [];
		try {
			for (let page = 1; ; page++) {
				const list = await adminTeams({page, size: 200});
				options.push(...(list?.items ?? []).map(team => ({kind: 'team' as const, id: team.id, label: team.name})));
				if (!list?.has_more) break;
			}
		} catch (e: any) {
			store.toast(store.getTranslation('assignments.load_error'), {type: 'error', description: errorMessage(e, '')});
		}
		teams.value = options;
	}

	watch(
		() => props.active,
		async active => {
			if (!active || data.value) return;
			await Promise.all([load(path), loadTeams()]);
		},
		{immediate: true}
	);

	return (
		<View class='shrink min-w-auto block space-y-3' classList={props.classList}>
			<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
				{t('access')}
			</Text>
			<If
				when={!unref(data) && props.active}
				else={
					<If when={unref(data)}>
						<SettingsAssignmentPicker
							modelValue={unref(targets)}
							options={teams.value}
							kinds={unref(data).kinds}
							disabled={!store.hasPermission(ADMIN_TEAMS_EDIT)}
							description={t('access_desc')}
							describe={() => t('access_effect')}
							inheritedHint={t('access_inherited')}
							inheritedTo='/settings/teams'
							emptyTitle={t('access_empty_title')}
							emptyHint={t('access_empty_hint')}
							testId='model-access'
							onUpdateModelValue={unref(stage)}
						/>
					</If>
				}
			>
				<View class='block space-y-2'>
					<ShadSkeleton class='h-4 w-2/3' />
					<ShadSkeleton class='h-12 w-full' />
					<ShadSkeleton class='h-12 w-full' />
				</View>
			</If>
		</View>
	);
}
