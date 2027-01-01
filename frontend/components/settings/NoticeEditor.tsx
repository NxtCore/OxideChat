import {View, Text, Scroll} from 'nsh';
import {useEmit, each, unref} from '../../lib/vue';
import {DisabledArea, HtmlForm} from '../../ui/html';
import SettingsMarkdownField from './MarkdownField';
import SettingsConfigFileNotice from './ConfigFileNotice';
import SettingsAssignmentPicker from './AssignmentPicker';
import {
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadLabel,
	ShadInput,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadSwitch,
	ShadDialogFooter,
	ShadButton,
} from '../../ui';
import {useMainStore} from '../../stores';
import type {AssignmentTarget} from '../../../legacy/types/assignments';
import type {AdminNotice} from '../../../legacy/types/generated/AdminNotice';
import type {ManualNoticeInput} from '../../../legacy/types/generated/ManualNoticeInput';
import {useNuxtApp} from '../../lib/nuxt';
import {useAssignments} from '../../composables/useAssignments';
import {ref, computed, watch, reactive, onMounted} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function SettingsNoticeEditor(props: {row: AdminNotice | null} & ComponentProps) {
	const emit = useEmit(props);
	const store = useMainStore();
	const {$customFetch} = useNuxtApp();
	const t = (key: string, args?: Record<string, string>) => store.getTranslation(`notices.admin.${key}`, args);
	const {data, targets, stage, load} = useAssignments({standalone: true});
	const everyone: AssignmentTarget = {kind: 'everyone', label: '', id: null, inherited: false, owner: false, role: null};
	const notice = props.row?.notice;
	const managed = props.row?.managed_by_config_file ?? false;
	const title = ref(notice?.title ?? '');
	const body = ref(notice?.body ?? '');
	const link = ref(notice?.link ?? '');
	const level = ref(notice?.level ?? 'info');
	const dismissible = ref(notice?.dismissible ?? true);
	const start = scheduleField('notice-start', 'starts', notice?.starts_at);
	const end = scheduleField('notice-end', 'ends', notice?.ends_at);
	const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const invalidTime = computed(() => {
		if ((start.local && !start.instant) || (end.local && !end.instant)) return 'nonexistent_time';
		if (start.instant && end.instant && Date.parse(start.instant) >= Date.parse(end.instant)) return 'bad_time';
		return null;
	});
	const saving = ref(false);
	const failed = ref(false);
	const ready = computed(() => !notice || !!data.value);
	const hasPeople = computed(() => targets.value.some(({kind}) => ['everyone', 'user', 'team'].includes(kind)));
	const scoped = (target: AssignmentTarget) => ['model', 'preset', 'provider'].includes(target.kind);
	const missingScope = computed(() => props.row?.model_scoped && !data.value?.targets.some(scoped) && !targets.value.some(scoped));
	const base = '/api/v1/admin/notices';

	function localTime(date: Date) {
		return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace(/:00$/, '');
	}

	function utcOffset(date: Date) {
		const minutes = -date.getTimezoneOffset();
		const digits = (value: number) => String(value).padStart(2, '0');
		return `UTC${minutes < 0 ? '-' : '+'}${digits(Math.floor(Math.abs(minutes) / 60))}:${digits(Math.abs(minutes) % 60)}`;
	}

	function scheduleField(id: string, label: string, original?: string | null) {
		const initial = original ? localTime(new Date(original)) : '';
		const initialOffset = original ? utcOffset(new Date(original)) : '';
		const local = ref(initial);
		const offset = ref(initialOffset);
		const choices = computed(() => {
			const first = new Date(local.value);
			if (!Number.isFinite(first.getTime()) || localTime(first) !== local.value) return [];
			const tomorrow = new Date(first.getTime() + 86400000);
			const shift = tomorrow.getTimezoneOffset() - first.getTimezoneOffset();
			const later = new Date(first.getTime() + shift * 60000);
			const times = shift > 0 && localTime(later) === local.value ? [first, later] : [first];
			return times.map(date => ({offset: utcOffset(date), instant: date.toISOString()}));
		});
		watch(choices, options => {
			offset.value = local.value === initial ? initialOffset : (options[0]?.offset ?? '');
		});
		const instant = computed(() => {
			if (original && local.value === initial && offset.value === initialOffset) return original;
			return choices.value.find(choice => choice.offset === offset.value)?.instant ?? choices.value[0]?.instant ?? null;
		});
		return reactive({id, label, local, offset, choices, instant});
	}

	function changeTargets(next: AssignmentTarget[]) {
		const hasEveryone = next.some(target => target.kind === 'everyone');
		const hasSpecificPeople = next.some(target => target.kind === 'team' || target.kind === 'user');
		if (!hasEveryone || !hasSpecificPeople) return stage(next);
		const wasEveryone = targets.value.some(target => target.kind === 'everyone');
		stage(next.filter(target => scoped(target) || (target.kind === 'everyone') !== wasEveryone));
	}

	if (!notice) stage([everyone]);
	onMounted(async () => {
		if (notice) {
			await load(`${base}/${notice.id}/assignments`);
			failed.value = !data.value;
		}
	});

	async function save() {
		if (managed || saving.value || !ready.value || !hasPeople.value || missingScope.value || invalidTime.value || !title.value.trim()) return;
		const input: ManualNoticeInput = {
			title: title.value,
			body: body.value || null,
			link: link.value || null,
			level: level.value,
			dismissible: level.value !== 'critical' && dismissible.value,
			starts_at: start.instant,
			ends_at: end.instant,
			assignments: {targets: targets.value.map(({kind, id}) => ({kind, ...(id ? {id} : {})}))},
		};
		saving.value = true;
		try {
			await $customFetch(notice ? `${base}/${notice.id}` : base, {method: notice ? 'PUT' : 'POST', body: input});
			emit('saved');
		} catch {
			store.toast(t('save_error'), {type: 'error'});
		} finally {
			saving.value = false;
		}
	}

	return (
		<ShadDialog open={true} onUpdateOpen={open => !open && !saving.value && emit('close')}>
			<ShadDialogContent class='max-h-[92dvh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-xl'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{t(managed ? 'view_notice' : props.row ? 'edit_notice' : 'create')}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{t('editor_hint')}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<HtmlForm class='flex min-h-0 min-w-0 flex-col gap-4' onSubmit={save}>
					<Scroll keyboardShouldPersistTaps='handled' class='shrink -mx-1' contentClass='block space-y-4 p-1'>
						<If when={managed}>
							<SettingsConfigFileNotice hint='notice' testID='notice-config-file' />
						</If>
						<DisabledArea disabled={managed}>
							<View class='grid gap-3 sm:grid-cols-[1fr_9rem]'>
								<View class='shrink block space-y-1.5'>
									<ShadLabel for='notice-title'>
										<Text class='shrink min-w-auto'>{t('headline')}</Text>
									</ShadLabel>
									<ShadInput
										id='notice-title'
										modelValue={title.value}
										onUpdateModelValue={($value: any) => {
											title.value = $value;
										}}
										required
										maxlength='160'
									/>
								</View>
								<View class='shrink block space-y-1.5'>
									<ShadLabel for='notice-level'>
										<Text class='shrink min-w-auto'>{t('level')}</Text>
									</ShadLabel>
									<ShadSelect
										modelValue={level.value}
										onUpdateModelValue={($value: any) => {
											level.value = $value;
										}}
									>
										<ShadSelectTrigger class='w-full' id='notice-level'>
											<ShadSelectValue />
										</ShadSelectTrigger>
										<ShadSelectContent>
											<Each of={each(['info', 'warning', 'critical'])} key={value => value}>
												{value => (
													<ShadSelectItem value={value()}>
														<Text>{t(value())}</Text>
													</ShadSelectItem>
												)}
											</Each>
										</ShadSelectContent>
									</ShadSelect>
								</View>
							</View>
							<View class='flex items-center gap-2'>
								<ShadSwitch
									id='notice-dismissible'
									modelValue={level.value !== 'critical' && dismissible.value}
									disabled={level.value === 'critical'}
									onUpdateModelValue={($event: any) => {
										dismissible.value = $event;
									}}
								/>
								<ShadLabel for='notice-dismissible'>
									<Text class='shrink min-w-auto'>{t(level.value === 'critical' ? 'critical_hint' : 'dismissible')}</Text>
								</ShadLabel>
							</View>
							<View class='block space-y-1.5'>
								<ShadLabel for='notice-body'>
									<Text class='shrink min-w-auto'>{t('body')}</Text>
								</ShadLabel>
								<SettingsMarkdownField
									id='notice-body'
									modelValue={body.value}
									onUpdateModelValue={($value: any) => {
										body.value = $value;
									}}
									maxlength={4000}
								/>
							</View>
							<View class='block space-y-1.5'>
								<ShadLabel for='notice-link'>
									<Text class='shrink min-w-auto'>{t('link')}</Text>
								</ShadLabel>
								<ShadInput
									id='notice-link'
									modelValue={link.value}
									onUpdateModelValue={($value: any) => {
										link.value = $value;
									}}
									type='url'
									pattern='https?://.+'
									maxlength='2048'
									placeholder='https://'
								/>
							</View>
							<View class='block'>
								<View class='grid gap-3 sm:grid-cols-2'>
									<Each of={each([unref(start), unref(end)])} key={field => field.id}>
										{field => (
											<View class='shrink block min-w-0 space-y-1.5'>
												<ShadLabel for={field().id}>
													<Text class='shrink min-w-auto'>{t(field().label)}</Text>
												</ShadLabel>
												<ShadInput
													id={field().id}
													modelValue={field().local}
													onUpdateModelValue={($value: any) => {
														field().local = $value;
													}}
													type='datetime-local'
													step='1'
												/>
												<If when={field().choices.length > 1}>
													<ShadSelect
														modelValue={field().offset}
														onUpdateModelValue={($value: any) => {
															field().offset = $value;
														}}
													>
														<ShadSelectTrigger accessibilityLabel={t('offset', {field: t(field().label)})} testID={field().id + '-offset'}>
															<ShadSelectValue />
														</ShadSelectTrigger>
														<ShadSelectContent>
															<Each of={each(field().choices)} key={choice => choice.offset}>
																{choice => (
																	<ShadSelectItem value={choice().offset}>
																		<Text>{choice().offset}</Text>
																	</ShadSelectItem>
																)}
															</Each>
														</ShadSelectContent>
													</ShadSelect>
												</If>
											</View>
										)}
									</Each>
								</View>
								<Text class='mt-1 text-xs text-muted-foreground' web={{element: 'p'}}>
									{t('time_hint')}
									{' · '}
									{unref(timezone)}
								</Text>
								<If when={invalidTime.value}>
									<Text class='text-sm text-destructive' role='alert' web={{element: 'p'}}>
										{t(invalidTime.value)}
									</Text>
								</If>
							</View>
							<If when={ready.value}>
								<SettingsAssignmentPicker
									modelValue={unref(targets)}
									context='notices'
									description={t('audience')}
									disabled={managed || saving.value}
									testId='notice-targets'
									onUpdateModelValue={changeTargets}
								/>
							</If>
							<If
								when={failed.value}
								else={
									<If
										when={!ready.value}
										else={
											<If
												when={!hasPeople.value}
												else={
													<If when={missingScope.value}>
														<Text class='text-sm text-destructive' role='alert' web={{element: 'p'}}>
															{t('missing_scope')}
														</Text>
													</If>
												}
											>
												<Text class='text-sm text-destructive' role='alert' web={{element: 'p'}}>
													{t('choose_people')}
												</Text>
											</If>
										}
									>
										<Text class='text-sm text-muted-foreground' role='status' web={{element: 'p'}}>
											{t('loading')}
										</Text>
									</If>
								}
							>
								<Text class='text-sm text-destructive' role='alert' web={{element: 'p'}}>
									{t('load_error')}
								</Text>
							</If>
						</DisabledArea>
					</Scroll>
					<ShadDialogFooter class='shrink-0'>
						<ShadButton
							type='button'
							variant='outline'
							disabled={saving.value}
							onClick={() => {
								emit('close');
							}}
						>
							<Text class='shrink min-w-auto'>{managed ? store.getTranslation('common.close') : t('cancel')}</Text>
						</ShadButton>
						<If when={!managed}>
							<ShadButton
								type='submit'
								testID='notice-save'
								disabled={saving.value || !title.value.trim() || !!invalidTime.value || !ready.value || !hasPeople.value || missingScope.value}
							>
								<Text class='shrink min-w-auto'>{t(props.row ? 'save' : 'create')}</Text>
							</ShadButton>
						</If>
					</ShadDialogFooter>
				</HtmlForm>
			</ShadDialogContent>
		</ShadDialog>
	);
}
