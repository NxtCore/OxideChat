import {View, Text} from 'nsh';
import {each, unref} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlButton} from '../../../ui/html';
import SettingsPage from '../../../components/settings/SettingsPage';
import ModelIcon from '../../../components/ModelIcon';
import SettingsProvidersConnection from '../../../components/settings/providers/Connection';
import SettingsProvidersEndpoints from '../../../components/settings/providers/Endpoints';
import SettingsProvidersModels from '../../../components/settings/providers/Models';
import SettingsProvidersCosts from '../../../components/settings/providers/Costs';
import SettingsProvidersSection from '../../../components/settings/providers/Section';
import {ShadButton, ShadInput, ShadBadge, ShadLabel, ShadSwitch} from '../../../ui';
import {ArrowLeft, Check, ChevronRight, CircleCheck, CircleX, Loader2, PlugZap, Search, Server} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {ProviderResponse} from '../../../../frontend/types/generated/ProviderResponse';
import {CLOUD_TEMPLATES, type CloudTemplate} from '../../../../frontend/utils/cloudProviders';
import {HOSTED_TEMPLATES, hostedTemplateOf, type HostedTemplate} from '../../../../frontend/utils/providerTemplates';
import {CHAT_PROTOCOLS} from '../../../../frontend/types/generated/protocols';
import {useRouter} from '../../../lib/nuxt';
import {useProviderSetup} from '../../../composables/useProviderSetup';
import {ref, watch, computed, onMounted} from '../../../lib/vue';
import {errorMessage} from '../../../utils/format';
import {adminProviders} from '../../../composables/api/providers';
import type {ComponentProps} from '../../../lib/vue';

interface Choice {
	key: string;
	name: string;
	icon: string;
	description: string;
	added?: boolean;
	preview?: boolean;
	pick: () => void;
}

export const meta: any = {titleKey: 'settings.tabs.providers', titleFallback: 'New Provider'};

export default function PagesSettingsProvidersNew(props: ComponentProps) {
	const STEPS = ['choose', 'connect', 'endpoints', 'models', 'costs', 'review'] as const;

	const store = useMainStore();
	const router = useRouter();
	const t = (key: string, params?: Record<string, string | number>) => store.getTranslation(`settings.providers.${key}`, params);
	const setup = useProviderSetup();

	const step = ref(0);
	const reached = ref(0);
	const search = ref('');
	const saving = ref(false);
	const configured = ref<ProviderResponse[]>([]);
	const chosenName = ref('');

	watch(step, value => (reached.value = Math.max(reached.value, value)));

	const hostedChoice = (template: HostedTemplate): Choice => {
		const saved = configured.value.find(provider => hostedTemplateOf(provider) === template);
		return {
			key: template.icon,
			name: template.name,
			icon: template.icon,
			description: t(`${template.icon}_description`),
			added: Boolean(saved),
			pick: () => (saved && !template.regions ? router.push(`/settings/providers/${saved.id}`) : begin(template.name, () => setup.startHosted(template))),
		};
	};

	const cloudChoice = (template: CloudTemplate): Choice => ({
		key: template.key,
		name: t(`cloud.${template.key}`),
		icon: template.icon,
		description: t(`cloud.${template.key}_short`),
		preview: template.preview,
		pick: () => begin(t(`cloud.${template.key}`), () => setup.startCustom(template)),
	});

	const groups = computed(() => {
		const query = search.value.trim().toLowerCase();
		const matches = (choice: Choice) => !query || `${choice.name} ${choice.description}`.toLowerCase().includes(query);
		return [
			{key: 'hosted', items: HOSTED_TEMPLATES.map(hostedChoice).filter(matches)},
			{key: 'cloud', items: CLOUD_TEMPLATES.map(cloudChoice).filter(matches)},
			{
				key: 'custom',
				items: [
					{
						key: 'custom',
						name: t('setup.custom'),
						icon: '',
						description: t('setup.custom_description'),
						pick: () => begin(t('setup.custom'), () => setup.startCustom()),
					},
				].filter(matches),
			},
		];
	});

	function begin(name: string, start: () => void) {
		start();
		chosenName.value = name;
		reached.value = 1;
		step.value = 1;
	}

	function stepProblem(): string | null {
		const current = STEPS[step.value];
		const problem = setup.problem();
		if (current === 'connect' && problem?.startsWith('settings.providers.setup.')) return problem;
		if (current === 'models' && setup.form.fixedModels) return setup.problem() === 'settings.providers.models_invalid' ? 'settings.providers.models_invalid' : null;
		if (current === 'costs' && setup.problem() === 'settings.providers.reported_cost_invalid') return 'settings.providers.reported_cost_invalid';
		return null;
	}

	function next() {
		const problem = stepProblem();
		if (problem) {
			store.toast(store.getTranslation(problem), {type: 'error'});
			return;
		}
		step.value += 1;
	}

	const testMessage = computed(() => {
		const result = setup.testResult;
		if (!result) return '';
		if (!result.success) return result.message || t('test_failed');
		return result.endpoint_checked ? t('test_success', {count: result.models_found}) : t('test_fixed', {count: result.models_found});
	});

	const protocolName = (protocol: string) => store.getTranslation(`developer.protocol.${protocol}`);

	const summary = computed(() => {
		const chat = setup.servedProtocols.filter(protocol => CHAT_PROTOCOLS.includes(protocol));
		const routes = setup.servedProtocols.filter(protocol => !CHAT_PROTOCOLS.includes(protocol));
		const cost = setup.form.reportedUnit;
		return [
			{step: 'connect', label: t('name'), value: setup.form.name || setup.hosted?.name || ''},
			{step: 'connect', label: t('base_url'), value: setup.baseUrl},
			{
				step: 'connect',
				label: t('setup.auth_title'),
				value: setup.form.googleAuth ? t('google_auth') : setup.form.awsAuth ? t('aws_keys') : setup.form.apiKey ? t('api_key') : t('setup.no_key'),
			},
			{
				step: 'endpoints',
				label: t('setup.chat_title'),
				value:
					chat
						.map(protocol => (protocol === setup.mainProtocol ? `${protocolName(protocol)} (${t('setup.chat_default')})` : protocolName(protocol)))
						.join(', ') || t('setup.endpoints_own_api'),
			},
			{step: 'endpoints', label: t('setup.routes_title'), value: routes.map(protocolName).join(', ') || '—'},
			{
				step: 'models',
				label: t('setup.models_title'),
				value: setup.form.fixedModels ? setup.form.models.map(model => model.alias || model.id).join(', ') : t('setup.models_discover'),
			},
			{step: 'costs', label: t('setup.costs_title'), value: t(`reported_cost_${cost}`) + (cost === 'currency' ? ` (${setup.form.reportedCurrency})` : '')},
		];
	});

	async function save() {
		const problem = setup.problem();
		if (problem) {
			store.toast(store.getTranslation(problem), {type: 'error'});
			return;
		}
		saving.value = true;
		try {
			const saved = await setup.save();
			store.toast(t('save_success'), {type: 'success'});
			await router.replace(`/settings/providers/${saved.id}`);
		} catch (e: any) {
			store.toast(t('save_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			saving.value = false;
		}
	}

	onMounted(async () => {
		setup.loadRates();
		try {
			configured.value = ((await adminProviders()) as ProviderResponse[]) ?? [];
		} catch (e) {
			console.error('Failed to load providers:', e);
		}
	});

	return (
		<SettingsPage
			title={t('add_provider')}
			description={step.value === 0 ? t('setup.choose_description') : chosenName.value}
			leadingSlot={() => (
				<ShadButton
					class='shrink-0'
					variant='ghost'
					size='icon'
					accessibilityLabel={t('setup.back')}
					testID='provider-setup-back'
					onClick={() => {
						router.push('/settings/providers');
					}}
				>
					<ArrowLeft class='h-4 w-4' />
				</ShadButton>
			)}
		>
			<View class='mb-6 flex flex-wrap items-center gap-2' testID='provider-steps' web={{element: 'ol'}}>
				<Each of={each(STEPS)} key={(name, index) => name}>
					{(name, index) => (
						<>
							<View class='shrink min-w-auto block' web={{element: 'li'}}>
								<HtmlButton
									class='flex items-center gap-2 rounded-md px-1 py-0.5 disabled:cursor-default'
									type='button'
									disabled={index() > reached.value || index() === step.value}
									aria-current={index() === step.value ? 'step' : undefined}
									testID={`provider-step-${name()}`}
									onClick={() => {
										step.value = index();
									}}
								>
									<View
										class={cx(
											'shrink flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold',
											index() < step.value
												? 'bg-primary text-primary-foreground'
												: index() === step.value
													? 'border-2 border-primary text-foreground'
													: 'border border-border text-muted-foreground'
										)}
									>
										<If when={index() < step.value} else={<Text class='shrink min-w-auto'>{index() + 1}</Text>}>
											<Check class='h-3.5 w-3.5' />
										</If>
									</View>
									<Text class={cx('shrink min-w-auto text-sm', index() === step.value ? 'font-medium text-foreground' : 'text-muted-foreground')}>
										{t(`setup.step_${name()}`)}
									</Text>
								</HtmlButton>
							</View>
							<If when={index() < STEPS.length - 1}>
								<View class='shrink hidden h-px w-6 bg-border sm:block' accessibilityElementsHidden web={{element: 'li'}} />
							</If>
						</>
					)}
				</Each>
			</View>
			<If
				when={step.value === 0}
				else={
					<View class='block space-y-5'>
						<If
							when={STEPS[step.value] === 'connect'}
							else={
								<If
									when={STEPS[step.value] === 'endpoints'}
									else={
										<If
											when={STEPS[step.value] === 'models'}
											else={
												<If
													when={STEPS[step.value] === 'costs'}
													else={
														<SettingsProvidersSection title={t('setup.review_title')} description={t('setup.review_description')}>
															<View class='block -mx-5 border-y border-border'>
																<Each of={each(summary.value)} key={row => row.step}>
																	{row => (
																		<View class='border-b border-border last:border-b-0 flex items-start gap-4 px-5 py-3'>
																			<Text class='w-40 shrink-0 text-sm text-muted-foreground'>{row().label}</Text>
																			<Text class={cx('min-w-0 flex-1 break-words text-sm')}>{row().value}</Text>
																			<HtmlButton
																				class='min-w-auto shrink-0 text-xs text-primary hover:underline'
																				type='button'
																				onClick={() => {
																					step.value = STEPS.indexOf(row().step);
																				}}
																			>
																				<Text>{t('setup.change')}</Text>
																			</HtmlButton>
																		</View>
																	)}
																</Each>
															</View>
															<View class='flex items-center justify-between gap-3'>
																<View class='shrink min-w-auto block space-y-0.5'>
																	<ShadLabel for='provider-enabled'>
																		<Text class='shrink min-w-auto'>{t('enabled')}</Text>
																	</ShadLabel>
																	<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
																		{t('enabled_hint')}
																	</Text>
																</View>
																<ShadSwitch
																	id='provider-enabled'
																	modelValue={unref(setup).form.isEnabled}
																	onUpdateModelValue={($value: any) => {
																		unref(setup).form.isEnabled = $value;
																	}}
																	testID='provider-enabled'
																/>
															</View>
														</SettingsProvidersSection>
													}
												>
													<SettingsProvidersCosts setup={unref(setup)} />
												</If>
											}
										>
											<SettingsProvidersModels setup={unref(setup)} />
										</If>
									}
								>
									<SettingsProvidersEndpoints setup={unref(setup)} />
								</If>
							}
						>
							<SettingsProvidersConnection setup={unref(setup)} />
						</If>
						<If when={STEPS[step.value] === 'connect' || STEPS[step.value] === 'review'}>
							<SettingsProvidersSection
								title={t('setup.check_title')}
								description={t('setup.check_description')}
								actionsSlot={() => (
									<ShadButton
										variant='outline'
										size='sm'
										disabled={!unref(setup).canTest || unref(setup).testing}
										testID='provider-test'
										onClick={() => {
											unref(setup).test();
										}}
									>
										<If when={unref(setup).testing} else={<PlugZap class='h-4 w-4' />}>
											<Loader2 class='h-4 w-4 animate-spin' />
										</If>
										<Text class='shrink min-w-auto'>{t('test')}</Text>
									</ShadButton>
								)}
							>
								<If when={unref(setup).testResult}>
									<View
										class={cx('flex items-start gap-2 text-sm', unref(setup).testResult.success ? '' : 'text-destructive')}
										testID='provider-test-result'
										web={{element: 'p'}}
									>
										<If when={unref(setup).testResult.success} else={<CircleX class='mt-0.5 h-4 w-4 shrink-0' />}>
											<CircleCheck class='mt-0.5 h-4 w-4 shrink-0 text-success' />
										</If>
										<Text class='shrink min-w-auto'>{testMessage.value}</Text>
									</View>
								</If>
							</SettingsProvidersSection>
						</If>
						<View class='flex items-center justify-between border-t border-border pt-4'>
							<ShadButton
								variant='outline'
								onClick={() => {
									step.value -= 1;
								}}
							>
								<ArrowLeft class='h-4 w-4' />
								<Text class='shrink min-w-auto'>{t('setup.back')}</Text>
							</ShadButton>
							<If
								when={STEPS[step.value] !== 'review'}
								else={
									<ShadButton disabled={saving.value} testID='provider-save' onClick={save}>
										<If when={saving.value}>
											<Loader2 class='h-4 w-4 animate-spin' />
										</If>
										<Text class='shrink min-w-auto'>{t('setup.save')}</Text>
									</ShadButton>
								}
							>
								<ShadButton testID='provider-next' onClick={next}>
									<Text class='shrink min-w-auto'>{t(`setup.continue_${STEPS[step.value + 1]}`)}</Text>
									<ChevronRight class='h-4 w-4' />
								</ShadButton>
							</If>
						</View>
					</View>
				}
			>
				<View class='block space-y-6'>
					<View class='block relative w-full sm:w-96'>
						<Search class='pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground' />
						<ShadInput
							class='pl-9'
							modelValue={search.value}
							onUpdateModelValue={($value: any) => {
								search.value = $value;
							}}
							type='search'
							placeholder={t('setup.choose_search')}
							accessibilityLabel={t('setup.choose_search')}
						/>
					</View>
					<Each of={each(groups.value)} key={group => group.key}>
						{group => (
							<View class='block' classList={{hidden: !group().items.length}} web={{element: 'section'}}>
								<Text class='text-sm font-semibold' role='header' accessibilityLevel={3}>
									{t(`setup.group_${group().key}`)}
								</Text>
								<Text class='mb-2.5 text-xs text-muted-foreground' web={{element: 'p'}}>
									{t(`setup.group_${group().key}_description`)}
								</Text>
								<View class='grid gap-3 sm:grid-cols-2 xl:grid-cols-3'>
									<Each of={each(group().items)} key={item => item.key}>
										{item => (
											<HtmlButton
												class={cx(
													'shrink flex items-start gap-3 rounded-lg border border-border bg-card p-3 text-left transition-colors hover:border-primary/60 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
													item().added ? 'opacity-60' : ''
												)}
												type='button'
												testID={`provider-add-${item().key}`}
												onClick={() => {
													item().pick();
												}}
											>
												<View class='flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted/60'>
													<If when={item().key === 'custom'} else={<ModelIcon provider={item().icon} size='h-[18px] w-[18px]' />}>
														<Server class='h-[18px] w-[18px]' />
													</If>
												</View>
												<View class='block min-w-0 flex-1'>
													<View class='flex items-center gap-2 text-sm font-medium' web={{element: 'p'}}>
														<Text class='shrink min-w-auto'>{item().name}</Text>
														<If when={item().added}>
															<ShadBadge variant='secondary'>
																<Text class='shrink min-w-auto'>{t('setup.added')}</Text>
															</ShadBadge>
														</If>
														<If when={item().preview}>
															<ShadBadge variant='outline'>
																<Text class='shrink min-w-auto'>{t('cloud.preview')}</Text>
															</ShadBadge>
														</If>
													</View>
													<Text class='mt-0.5 text-xs leading-snug text-muted-foreground' web={{element: 'p'}}>
														{item().description}
													</Text>
												</View>
											</HtmlButton>
										)}
									</Each>
								</View>
							</View>
						)}
					</Each>
				</View>
			</If>
		</SettingsPage>
	);
}
