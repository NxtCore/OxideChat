import {View, Text} from 'nsh';
import {attributes} from '../../../lib/page-parts';
import {useEmit, each, unref, Dynamic} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlLabel} from '../../../ui/html';
import SettingsRow from '../Row';
import SettingsGuardScoreBar from './ScoreBar';
import {ShadTextarea, ShadLabel, ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem, ShadSwitch, ShadButton} from '../../../ui';
import {CircleCheck, Eye, FlaskConical, Loader2, ShieldX, Shuffle} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useGuardStore} from '../../../stores/guardStore';
import {ADMIN_GUARD_VIEW} from '../../../../frontend/types/generated/permissions';
import type {GuardRuleInput} from '../../../../frontend/types/generated/GuardRuleInput';
import type {GuardSource} from '../../../../frontend/types/generated/GuardSource';
import type {GuardTestRequest} from '../../../../frontend/types/generated/GuardTestRequest';
import type {GuardTestResponse} from '../../../../frontend/types/generated/GuardTestResponse';
import {useAssignmentOptions} from '../../../composables/useAssignmentOptions';
import {ref, onMounted, computed} from '../../../lib/vue';
import {useNuxtApp} from '../../../lib/nuxt';
import {guardErrorMessage, GUARD_SOURCES} from '../../../utils/guard';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsGuardTestPanel(
	props: {
		/** Tests this unsaved rule instead of the stored ones. */
		draft?: GuardRuleInput;
		/** Fewer inputs, to sit beside the editor. */
		compact?: boolean;
	} & ComponentProps
) {
	const emit = useEmit(props);

	const store = useMainStore();
	const guardStore = useGuardStore();
	const t = (key: string) => store.getTranslation(`guard.settings.test.${key}`);
	const {users, searchUsers} = useAssignmentOptions();

	const prompt = ref('');
	const systemPrompt = ref('');
	const source = ref<GuardSource>('web_chat');
	const ruleChoice = ref('all');
	const subjectUser = ref('none');
	const includeMonitor = ref(true);
	const running = ref(false);
	const result = ref<GuardTestResponse | null>(null);

	onMounted(() => {
		if (props.draft) return;
		if (store.hasPermission(ADMIN_GUARD_VIEW)) guardStore.ensureRules().catch(() => {});
		searchUsers().catch(() => {});
	});

	const outcomeClass = computed(() => {
		const action = result.value?.outcome.action;
		if (action === 'block') return 'border-destructive/40 bg-destructive/10 text-destructive';
		if (action === 'log_only' || action === 'reroute') return 'border-primary/30 bg-primary/5 text-foreground';
		return 'border-border bg-card text-foreground';
	});
	const outcomeIcon = computed(() => ({block: ShieldX, log_only: Eye, reroute: Shuffle})[result.value?.outcome.action ?? ''] ?? CircleCheck);
	const outcomeTitle = computed(() => {
		const outcome = result.value?.outcome;
		if (!outcome?.action) return t('outcome.pass');
		return store.getTranslation(`guard.settings.test.outcome.${outcome.action}`, {rule: outcome.rule_name ?? ''});
	});

	async function run() {
		running.value = true;
		const body: GuardTestRequest = {
			messages: [{role: 'user', content: prompt.value}],
			...(systemPrompt.value.trim() ? {system_prompt: systemPrompt.value} : {}),
			...(!props.draft && ruleChoice.value === 'all' && subjectUser.value !== 'none' ? {subject: {user_id: subjectUser.value}} : {}),
			source: source.value,
			rules: props.draft ? {draft: props.draft} : ruleChoice.value === 'all' ? 'all' : {ids: [ruleChoice.value]},
			include_monitor: includeMonitor.value,
		};
		try {
			result.value = await useNuxtApp().$customFetch<GuardTestResponse>('/api/v1/admin/guard/test', {method: 'POST', body});
			emit('result', result.value);
		} catch (e: any) {
			store.toast(t('error'), {type: 'error', description: guardErrorMessage(e, '')});
		} finally {
			running.value = false;
		}
	}

	return (
		<View class='shrink min-w-auto block space-y-4' testID='guard-test-panel'>
			<View class={cx('block', props.compact ? '' : 'rounded-lg border border-border bg-card p-4')}>
				<SettingsRow label={t('prompt')} hint={props.compact ? undefined : t('prompt_hint')} stacked>
					<ShadTextarea
						modelValue={prompt.value}
						onUpdateModelValue={($value: any) => {
							prompt.value = $value;
						}}
						rows={props.compact ? 3 : 4}
						placeholder={t('prompt_placeholder')}
						testID='guard-test-prompt'
					/>
				</SettingsRow>
				<If when={!props.compact}>
					<SettingsRow label={t('system_prompt')} hint={t('system_prompt_hint')} stacked>
						<ShadTextarea
							modelValue={systemPrompt.value}
							onUpdateModelValue={($value: any) => {
								systemPrompt.value = $value;
							}}
							rows='2'
							testID='guard-test-system-prompt'
						/>
					</SettingsRow>
				</If>
				<View class={cx('grid gap-4 border-b border-border py-4', props.compact ? '' : 'sm:grid-cols-3')}>
					<If when={!props.draft}>
						<View class='shrink block space-y-1.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{t('rules')}</Text>
							</ShadLabel>
							<ShadSelect
								modelValue={ruleChoice.value}
								onUpdateModelValue={($value: any) => {
									ruleChoice.value = $value;
								}}
							>
								<ShadSelectTrigger testID='guard-test-rules'>
									<ShadSelectValue />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<ShadSelectItem value='all'>
										<Text>{t('rules_all')}</Text>
									</ShadSelectItem>
									<Each of={each(guardStore.rules)} key={rule => rule.id}>
										{rule => (
											<ShadSelectItem value={rule().id}>
												<Text>{rule().name}</Text>
											</ShadSelectItem>
										)}
									</Each>
								</ShadSelectContent>
							</ShadSelect>
						</View>
					</If>
					<View class='shrink block space-y-1.5'>
						<ShadLabel>
							<Text class='shrink min-w-auto'>{t('source')}</Text>
						</ShadLabel>
						<ShadSelect
							modelValue={source.value}
							onUpdateModelValue={($value: any) => {
								source.value = $value;
							}}
						>
							<ShadSelectTrigger testID='guard-test-source'>
								<ShadSelectValue />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<Each of={each(GUARD_SOURCES)} key={option => option}>
									{option => (
										<ShadSelectItem value={option()}>
											<Text>{store.getTranslation(`guard.settings.source.${option()}`)}</Text>
										</ShadSelectItem>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
					</View>
					<If when={!props.draft && ruleChoice.value === 'all' && unref(users).length > 0}>
						<View class='shrink block space-y-1.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{t('subject')}</Text>
							</ShadLabel>
							<ShadSelect
								modelValue={subjectUser.value}
								onUpdateModelValue={($value: any) => {
									subjectUser.value = $value;
								}}
							>
								<ShadSelectTrigger testID='guard-test-subject'>
									<ShadSelectValue />
								</ShadSelectTrigger>
								<ShadSelectContent>
									<ShadSelectItem value='none'>
										<Text>{t('subject_none')}</Text>
									</ShadSelectItem>
									<Each of={each(unref(users))} key={user => user.id ?? ''}>
										{user => (
											<ShadSelectItem value={user().id ?? ''}>
												<Text>{user().label}</Text>
											</ShadSelectItem>
										)}
									</Each>
								</ShadSelectContent>
							</ShadSelect>
						</View>
					</If>
				</View>
				<View class='flex flex-wrap items-center justify-between gap-3 pt-4'>
					<If when={!props.compact}>
						<HtmlLabel class='shrink min-w-auto flex items-center gap-2 text-sm text-muted-foreground'>
							<ShadSwitch
								modelValue={includeMonitor.value}
								onUpdateModelValue={($value: any) => {
									includeMonitor.value = $value;
								}}
								testID='guard-test-include-monitor'
							/>
							<Text class='shrink min-w-auto'>{t('include_monitor')}</Text>
						</HtmlLabel>
					</If>
					<ShadButton class={cx(props.compact ? 'w-full' : '')} disabled={running.value || !prompt.value.trim()} testID='guard-test-run' onClick={run}>
						<If when={running.value} else={<FlaskConical class='h-4 w-4' />}>
							<Loader2 class='h-4 w-4 animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{t('run')}</Text>
					</ShadButton>
				</View>
				<Text class='mt-2 text-xs text-muted-foreground' web={{element: 'p'}}>
					{t('cost_note')}
				</Text>
			</View>
			<If when={result.value}>
				<View
					class={cx('border-border flex items-start gap-3 rounded-lg border p-4', outcomeClass.value)}
					testID='guard-test-outcome'
					{...attributes({'data-action': result.value?.outcome.action ?? 'pass'})}
				>
					<Dynamic class='mt-0.5 h-5 w-5 shrink-0' is={outcomeIcon.value} />
					<View class='shrink block min-w-0 space-y-1'>
						<Text class='font-medium' web={{element: 'p'}}>
							{outcomeTitle.value}
						</Text>
						<If when={result.value.outcome.message}>
							<Text class='text-sm' testID='guard-test-message' web={{element: 'p'}}>
								{result.value.outcome.message}
							</Text>
						</If>
						<Text class='text-xs opacity-80' web={{element: 'p'}}>
							{store.getTranslation('guard.settings.test.latency', {ms: String(result.value.latency_ms)})}
						</Text>
					</View>
				</View>
				<If when={result.value.results.length === 0}>
					<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
						{t('no_rules')}
					</Text>
				</If>
				<Each of={each(result.value.results)} key={row => row.rule_id}>
					{row => (
						<View class='block rounded-lg border border-border bg-card p-4' testID='guard-test-result' {...attributes({'data-matched': row().matched})}>
							<View class='flex flex-wrap items-center gap-2'>
								<Text class='shrink min-w-auto font-medium text-foreground'>{row().rule_name}</Text>
								<Text
									class={cx(
										'shrink min-w-auto rounded-full px-2 py-0.5 text-xs',
										row().mode === 'enforce' ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
									)}
								>
									{store.getTranslation(`guard.settings.mode.${row().mode}`)}
								</Text>
								<If when={row().matched}>
									<Text class='shrink min-w-auto rounded-full bg-destructive/10 px-2 py-0.5 text-xs text-destructive'>{t('matched')}</Text>
								</If>
								<If when={row().label}>
									<Text class='shrink min-w-auto rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground'>{row().label}</Text>
								</If>
								<Text class='shrink min-w-auto ml-auto text-xs text-muted-foreground'>
									{row().latency_ms}
									{' ms'}
								</Text>
							</View>
							<If when={row().score !== null}>
								<SettingsGuardScoreBar class='mt-3' score={row().score} threshold={row().threshold} />
							</If>
							<If when={row().reason}>
								<Text class='mt-2 text-sm text-muted-foreground' testID='guard-test-reason' web={{element: 'p'}}>
									{row().reason}
								</Text>
							</If>
							<If when={row().error}>
								<Text class='mt-2 text-sm text-destructive' web={{element: 'p'}}>
									{row().error}
								</Text>
							</If>
							<If when={row().strategy}>
								<Text class='mt-2 text-xs text-muted-foreground' web={{element: 'p'}}>
									{t(`strategy.${row().strategy}`)}
								</Text>
							</If>
						</View>
					)}
				</Each>
			</If>
		</View>
	);
}
