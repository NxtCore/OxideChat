import {View, Text, Scroll} from 'nsh';
import {each, unref} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlButton, HtmlForm} from '../../../ui/html';
import SettingsAssignmentPicker from '../AssignmentPicker';
import {ShadInput, ShadButton} from '../../../ui';
import {TriangleAlert} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {AssignmentOption} from '../../../../frontend/types/assignments';
import type {AccessLabelsResponse} from '../../../../frontend/types/generated/AccessLabelsResponse';
import {useAssignments} from '../../../composables/useAssignments';
import {useAssignmentOptions} from '../../../composables/useAssignmentOptions';
import {ref, computed, onMounted} from '../../../lib/vue';
import {knowledgeAccessLabels, ragErrorMessage, knowledgeLabelAssignmentsPath} from '../../../composables/api/rag';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsKnowledgeAccessLabels(props: {id: string; canManage: boolean} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string, params?: Record<string, string>) => store.getTranslation(`knowledge.access.${key}`, params);
	const {data, targets: staged, isDirty, load, stage, confirmDiscard} = useAssignments({saved: reload});
	const {teams, roles, users, searchUsers, load: loadOptions} = useAssignmentOptions();
	const labels = ref<AccessLabelsResponse | null>(null);
	const selected = ref<string | null>(null);
	const newLabel = ref('');

	const options = computed<AssignmentOption[]>(() => [...teams.value, ...roles.value, ...users.value]);

	const describe = (target: AssignmentOption) => t(`effect.${target.kind}`, {name: target.label});

	async function reload() {
		try {
			labels.value = await knowledgeAccessLabels(props.id);
		} catch (error: any) {
			store.toast(t('load_error'), {type: 'error', description: ragErrorMessage(error, '')});
		}
	}

	async function select(label: string) {
		if (label === selected.value || (isDirty.value && !(await confirmDiscard()))) return;
		selected.value = label;
		await load(knowledgeLabelAssignmentsPath(props.id, label));
	}

	async function add() {
		const label = newLabel.value.trim();
		newLabel.value = '';
		if (labels.value && !labels.value.labels.some(entry => entry.label === label)) {
			labels.value.labels.push({label, found: false, holders: 0});
		}
		await select(label);
	}

	onMounted(async () => {
		await Promise.all([reload(), loadOptions()]);
	});

	return (
		<View class='shrink min-w-auto block space-y-4' testID='knowledge-access' classList={props.classList}>
			<View class='block'>
				<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
					{t('title')}
				</Text>
				<If
					when={labels.value && !labels.value.field}
					else={
						<If when={labels.value?.field}>
							<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
								{t('description', {field: labels.value.field})}
							</Text>
						</If>
					}
				>
					<Text class='text-sm text-muted-foreground' testID='knowledge-access-off' web={{element: 'p'}}>
						{t('off')}
					</Text>
				</If>
			</View>
			<If when={labels.value?.field}>
				<If when={labels.value.unassigned > 0}>
					<View
						class='flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive'
						testID='knowledge-access-unassigned'
						web={{element: 'p'}}
					>
						<TriangleAlert class='mt-0.5 h-4 w-4 shrink-0' />
						<Text class='shrink min-w-auto'>{t('unassigned', {count: String(labels.value.unassigned)})}</Text>
					</View>
				</If>
				<If
					when={labels.value.error}
					else={
						<If when={!labels.value.labels.some(label => label.found)}>
							<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
								{t('none_found')}
							</Text>
						</If>
					}
				>
					<Text class='text-sm text-muted-foreground' testID='knowledge-access-error' web={{element: 'p'}}>
						{t('store_error', {reason: store.getTranslation(`rag.store_error.${labels.value.error}`)})}
					</Text>
				</If>
				<View class='grid gap-4 md:grid-cols-[minmax(0,16rem)_1fr]'>
					<View class='shrink block space-y-2'>
						<Scroll keyboardShouldPersistTaps='handled' class='max-h-96' contentClass='block space-y-1' web={{element: 'ul'}}>
							<Each of={each(labels.value.labels)} key={label => label.label}>
								{label => (
									<View class='block' web={{element: 'li'}}>
										<HtmlButton
											class={cx('flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted', {
												'bg-muted': selected.value === label().label,
											})}
											type='button'
											testID={`knowledge-access-label-${label().label}`}
											onClick={() => {
												select(label().label);
											}}
										>
											<Text
												class={cx('shrink truncate font-mono text-xs', {'italic text-muted-foreground': !label().found})}
												accessibilityHint={label().found ? label().label : t('not_found')}
											>
												{label().label}
											</Text>
											<Text class={cx('min-w-auto shrink-0 text-xs', label().holders ? 'text-muted-foreground' : 'text-destructive')}>
												{label().holders ? t('holders', {count: String(label().holders)}) : t('nobody')}
											</Text>
										</HtmlButton>
									</View>
								)}
							</Each>
						</Scroll>
						<If when={props.canManage}>
							<HtmlForm class='flex gap-2' onSubmit={add}>
								<ShadInput
									class='flex-1'
									modelValue={newLabel.value}
									onUpdateModelValue={($value: any) => {
										newLabel.value = $value;
									}}
									maxlength='200'
									placeholder={t('add_placeholder')}
									testID='knowledge-access-new'
								/>
								<ShadButton type='submit' variant='outline' disabled={!newLabel.value.trim()} testID='knowledge-access-add'>
									<Text class='shrink min-w-auto'>{t('add')}</Text>
								</ShadButton>
							</HtmlForm>
						</If>
					</View>
					<View class='shrink block'>
						<If
							when={!selected.value}
							else={
								<SettingsAssignmentPicker
									modelValue={unref(staged)}
									options={options.value}
									kinds={unref(data)?.kinds ?? []}
									roles={[]}
									disabled={!unref(data)?.kinds.length}
									description={t('holders_of', {label: selected.value})}
									describe={describe}
									emptyHint={t('empty_hint')}
									testId='knowledge-access-holders'
									onUpdateModelValue={unref(stage)}
									onSearch={unref(searchUsers)}
								/>
							}
						>
							<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
								{t('pick')}
							</Text>
						</If>
					</View>
				</View>
			</If>
		</View>
	);
}
