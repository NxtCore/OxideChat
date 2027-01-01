import {View, Text} from 'nsh';
import {attributes} from '../../../lib/page-parts';
import {each, css} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {ShadSkeleton, ShadButton, ShadSwitch} from '../../../ui';
import {NuxtLink} from '../../../lib/nuxt';
import ConfigFileBadge from '../ConfigFileBadge';
import {Plus, ShieldAlert} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useGuardStore} from '../../../stores/guardStore';
import {ADMIN_GUARD_EDIT} from '../../../../legacy/types/generated/permissions';
import type {GuardRuleListItem} from '../../../../legacy/types/generated/GuardRuleListItem';
import {useRouter} from '../../../lib/nuxt';
import {computed, onMounted} from '../../../lib/vue';
import {errorMessage, formatCost} from '../../../utils/format';
import {guardActionOf, guardPolicySummary, guardRuleToInput, guardErrorReason} from '../../../utils/guard';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsGuardRuleList(props: ComponentProps) {
	const store = useMainStore();
	const guardStore = useGuardStore();
	const router = useRouter();
	const t = (key: string) => store.getTranslation(`guard.settings.${key}`);
	const canEdit = computed(() => store.hasPermission(ADMIN_GUARD_EDIT));

	onMounted(() => guardStore.ensureRules().catch(e => store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')})));

	function targetsText(rule: GuardRuleListItem) {
		if (rule.targets.some(target => target.kind === 'everyone')) return store.getTranslation('assignments.everyone');
		if (rule.targets.length === 0) return t('sentence.nobody');
		return rule.targets.map(target => target.label).join(', ');
	}

	function sentence(rule: GuardRuleListItem) {
		const template = store.getTranslation(`guard.settings.sentence.${guardActionOf(rule)}`);
		const args: Record<string, string> = {
			policy: guardPolicySummary(rule),
			targets: targetsText(rule),
			sources: rule.applies_to.map(source => t(`sentence.source.${source}`)).join(t('sentence.and')),
		};
		return template
			.split(/(\{\w+\})/)
			.filter(Boolean)
			.map(part => {
				const key = part.match(/^\{(\w+)\}$/)?.[1];
				return key && key in args ? {text: args[key], strong: true} : {text: part, strong: false};
			});
	}

	async function setEnabled(rule: GuardRuleListItem, enabled: boolean) {
		try {
			const saved = await guardStore.updateRule(rule.id, {...guardRuleToInput(rule), enabled});
			rule.enabled = enabled;
			rule.version = saved.version;
			store.toast(t(enabled ? 'enabled_toast' : 'disabled_toast'), {type: 'success'});
		} catch (e: any) {
			if (guardErrorReason(e) === 'conflict') {
				store.toast(store.getTranslation('guard.error.conflict'), {type: 'error'});
				guardStore.stale = true;
				guardStore.ensureRules().catch(() => {});
				return;
			}
			store.toast(t('save_error'), {type: 'error', description: errorMessage(e, '')});
		}
	}

	return (
		<If
			when={!guardStore.loaded}
			else={
				<If
					when={guardStore.rules.length === 0}
					else={
						<View class='shrink min-w-auto block space-y-3'>
							<Each of={each(guardStore.rules)} key={rule => rule.id}>
								{rule => (
									<View
										class='flex overflow-hidden rounded-xl border border-border bg-card transition-colors hover:border-primary/40'
										testID='guard-rule-card'
										{...attributes({'data-rule-name': rule().name})}
									>
										<View
											class={cx(
												'block w-1.5 shrink-0',
												!rule().enabled ? 'bg-muted' : rule().mode === 'enforce' ? 'bg-destructive' : 'bg-primary/50'
											)}
										/>
										<View class='flex min-w-0 flex-1 flex-wrap items-start gap-4 p-4'>
											<NuxtLink class='min-w-0 flex-1 basis-72' to={`/settings/guardrails/${rule().id}`}>
												<View class='flex flex-wrap items-center gap-2'>
													<Text class='shrink min-w-auto font-semibold text-foreground'>{rule().name}</Text>
													<Text
														class={cx(
															'shrink min-w-auto rounded-full px-2 py-0.5 text-xs font-medium',
															rule().mode === 'enforce' ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'
														)}
														testID='guard-rule-mode'
													>
														{t(`mode.${rule().mode}`)}
													</Text>
													<If when={!rule().enabled}>
														<Text class='shrink min-w-auto rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground'>
															{t('disabled')}
														</Text>
													</If>
													<If when={rule().managed_by_config_file}>
														<ConfigFileBadge />
													</If>
												</View>
												<Text class='mt-1.5 text-sm text-muted-foreground' testID='guard-rule-sentence' web={{element: 'p'}}>
													<Each of={each(sentence(rule()))} key={(part, index) => index}>
														{(part, index) => (
															<If when={part().strong} else={<>{part().text}</>}>
																<Text class='rounded bg-muted px-1.5 py-0.5 font-medium text-foreground'>{part().text}</Text>
															</If>
														)}
													</Each>
												</Text>
											</NuxtLink>
											<NuxtLink class='w-56 shrink-0 space-y-2' to={`/settings/guardrails/${rule().id}?tab=events`} testID='guard-rule-stats'>
												<View class='grid grid-cols-3 gap-2 text-center'>
													<View class='shrink block'>
														<Text class='text-lg font-semibold text-foreground' web={{element: 'p'}}>
															{rule().stats.checks}
														</Text>
														<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
															{t('stat.checks')}
														</Text>
													</View>
													<View class='shrink block'>
														<Text
															class={cx('text-lg font-semibold', rule().stats.matches > 0 ? 'text-destructive' : 'text-foreground')}
															web={{element: 'p'}}
														>
															{rule().stats.matches}
														</Text>
														<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
															{t('stat.matches')}
														</Text>
													</View>
													<View class='shrink block'>
														<Text class='text-lg font-semibold text-foreground whitespace-nowrap' web={{element: 'p'}}>
															{formatCost(rule().stats.cost)}
														</Text>
														<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
															{t('stat.cost')}
														</Text>
													</View>
												</View>
												<View class='block h-1.5 overflow-hidden rounded-full bg-muted'>
													<View
														class='block h-full rounded-full bg-destructive'
														style={css({width: `${rule().stats.checks ? (rule().stats.matches / rule().stats.checks) * 100 : 0}%`})}
													/>
												</View>
												<Text class='text-center text-xs text-muted-foreground' web={{element: 'p'}}>
													{t('stat.period')}{' '}
													<If when={rule().stats.errors > 0}>
														<Text class='text-destructive'>
															{'· '}
															{store.getTranslation('guard.settings.stats_errors', {errors: String(rule().stats.errors)})}
														</Text>
													</If>
												</Text>
											</NuxtLink>
											<If when={canEdit.value}>
												<ShadSwitch
													testID='guard-rule-enabled'
													modelValue={rule().enabled}
													disabled={rule().managed_by_config_file}
													accessibilityLabel={t('enabled')}
													onUpdateModelValue={value => setEnabled(rule(), Boolean(value))}
												/>
											</If>
										</View>
									</View>
								)}
							</Each>
						</View>
					}
				>
					<View
						class='shrink min-w-auto flex flex-col items-center rounded-xl border border-dashed border-border px-6 py-12 text-center'
						testID='guard-rules-empty'
					>
						<ShieldAlert class='mb-4 h-10 w-10 text-primary' />
						<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
							{t('empty_title')}
						</Text>
						<Text class='shrink mt-1 max-w-md text-sm text-muted-foreground' web={{element: 'p'}}>
							{t('empty_description')}
						</Text>
						<If when={canEdit.value}>
							<ShadButton
								class='mt-5'
								onClick={() => {
									router.push('/settings/guardrails/new');
								}}
							>
								<Plus class='h-4 w-4' />
								<Text class='shrink min-w-auto'>{t('create')}</Text>
							</ShadButton>
						</If>
					</View>
				</If>
			}
		>
			<View class='shrink min-w-auto block space-y-3' testID='guard-rules-loading'>
				<Each of={each(3)} key={n => n}>
					{n => <ShadSkeleton class='h-28 w-full rounded-xl' />}
				</Each>
			</View>
		</If>
	);
}
