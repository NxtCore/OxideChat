import {View, Text} from 'nsh';
import {unref} from '../../../lib/vue';
import SettingsAssignmentPicker from '../AssignmentPicker';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadDialogFooter, ShadButton} from '../../../ui';
import {useMainStore} from '../../../stores';
import type {AssignmentOption, AssignmentTarget} from '../../../../frontend/types/assignments';
import {useAssignments} from '../../../composables/useAssignments';
import {knowledgeAssignmentsPath} from '../../../composables/api/rag';
import {useAssignmentOptions} from '../../../composables/useAssignmentOptions';
import {ref, computed, onMounted} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsKnowledgeSharing(props: {id: string; perRecord?: boolean; managed?: boolean} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string, params?: Record<string, string>) => store.getTranslation(`knowledge.sharing.${key}`, params);
	const {data, targets: staged, load, stage} = useAssignments();
	const path = knowledgeAssignmentsPath(props.id);
	const {teams, roles, users, searchUsers, load: loadOptions} = useAssignmentOptions();
	const pending = ref<AssignmentTarget[] | null>(null);

	const options = computed<AssignmentOption[]>(() => [{kind: 'everyone', id: null, label: ''}, ...teams.value, ...roles.value, ...users.value]);

	const key = (target: AssignmentOption) => `${target.kind}:${target.id ?? ''}`;

	function describe(target: AssignmentOption) {
		const editor = 'role' in target && target.role === 'editor';
		return t(`effect.${target.kind}${editor ? '_editor' : ''}`, {name: target.label});
	}

	function change(targets: AssignmentTarget[]) {
		const known = new Set(staged.value.map(key));
		const broad = !props.managed && !props.perRecord && targets.some(target => target.kind !== 'user' && !known.has(key(target)));
		if (broad) pending.value = targets;
		else stage(targets);
	}

	function confirm() {
		const targets = pending.value;
		pending.value = null;
		if (targets) stage(targets);
	}

	onMounted(async () => {
		await load(path);
		await loadOptions();
	});

	return (
		<View class='shrink min-w-auto block space-y-3' classList={props.classList}>
			<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
				{t('title')}
			</Text>
			<SettingsAssignmentPicker
				modelValue={unref(staged)}
				options={options.value}
				kinds={unref(data)?.kinds ?? []}
				roles={unref(data)?.roles ?? []}
				disabled={!unref(data)?.kinds.length}
				description={t('description')}
				describe={describe}
				emptyHint={t('empty')}
				note={t(props.perRecord ? 'note_per_record' : 'note')}
				testId='knowledge-sharing'
				onUpdateModelValue={change}
				onSearch={unref(searchUsers)}
			/>
			<ShadDialog open={pending.value !== null} onUpdateOpen={open => !open && (pending.value = null)}>
				<ShadDialogContent>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{t('confirm_title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{t('confirm_description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								pending.value = null;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton testID='knowledge-sharing-confirm' onClick={confirm}>
							<Text class='shrink min-w-auto'>{t('confirm')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</View>
	);
}
