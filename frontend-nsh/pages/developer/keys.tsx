import {View, Text} from 'nsh';
import {each, onKeys} from '../../lib/vue';
import {cx} from '../../lib/utils';
import DeveloperKeyCard from '../../components/developer/KeyCard';
import DeveloperTeamKeys from '../../components/developer/TeamKeys';
import DeveloperKeyDialogs from '../../components/developer/KeyDialogs';
import {ShadButton, ShadSkeleton, ShadSwitch, ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadLabel, ShadInput, ShadDialogFooter} from '../../ui';
import {NuxtLink} from '../../lib/nuxt';
import {AlertTriangle, FlaskConical, KeyRound, Pencil, Plus} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useBudgetStore} from '../../stores/budgetStore';
import {useDeveloperStore} from '../../stores/developerStore';
import type {DeveloperKey} from '../../../frontend/types/developer';
import {useAsyncAction} from '../../composables/useAsyncAction';
import {computed, reactive, ref, onMounted} from '../../lib/vue';
import {useDeveloperKeyDialogs} from '../../composables/useDeveloperKeyDialogs';
import {keyStatus} from '../../utils/developer';
import {formatDateTime} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'developer.nav.keys', titleFallback: 'API Keys'};

export default function PagesDeveloperKeys(props: ComponentProps) {
	const store = useMainStore();
	const {run} = useAsyncAction();
	const developer = useDeveloperStore();
	const budgetStore = useBudgetStore();

	const budgetBlocked = computed(() => budgetStore.myStatus?.decision === 'block');
	const dialogs = reactive(useDeveloperKeyDialogs());
	const renameTarget = ref<DeveloperKey | null>(null);
	const renameValue = ref('');

	async function reload() {
		await developer.load().catch(() => {});
	}

	function toggleEnabled(apiKey: DeveloperKey, enabled: boolean) {
		return run(() => developer.updateKey(apiKey.id, {is_enabled: enabled}), null, 'developer.keys.update_error');
	}

	async function rename() {
		const target = renameTarget.value;
		if (!target || !renameValue.value.trim()) return;
		if (await run(() => developer.updateKey(target.id, {name: renameValue.value.trim()}), 'developer.keys.renamed', 'developer.keys.update_error')) {
			renameTarget.value = null;
		}
	}

	onMounted(() => {
		developer.ensureLoaded().catch(() => {});
		budgetStore.ensureMyBudget().catch(() => {});
	});

	return (
		<View class='shrink min-w-auto block w-full space-y-4'>
			<View class='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
				<View class='shrink block'>
					<Text class='text-lg font-semibold text-foreground' role='header' accessibilityLevel={2}>
						{store.getTranslation('developer.keys.title')}
					</Text>
					<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
						{store.getTranslation('developer.keys.description')}
					</Text>
				</View>
				<ShadButton
					size='sm'
					disabled={!developer.teams.length}
					onClick={() => {
						dialogs.createOpen = true;
					}}
				>
					<Plus class='h-4 w-4' />
					<Text class='shrink min-w-auto'>{store.getTranslation('developer.keys.create')}</Text>
				</ShadButton>
			</View>
			<If when={budgetBlocked.value}>
				<View class='flex items-start gap-3 rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-foreground' role='alert'>
					<AlertTriangle class='mt-0.5 h-4 w-4 shrink-0 text-destructive' />
					<View class='shrink min-w-auto block'>
						<Text class='font-medium' web={{element: 'p'}}>
							{store.getTranslation('developer.keys.budget_exhausted')}
						</Text>
						<Text class='text-muted-foreground' web={{element: 'p'}}>
							{store.getTranslation('developer.keys.budget_exhausted_hint')}
						</Text>
					</View>
				</View>
			</If>
			<If
				when={developer.loading && !developer.loaded}
				else={
					<If
						when={developer.error}
						else={
							<If
								when={!developer.keys.length}
								else={
									<View class='block space-y-3' web={{element: 'ul'}}>
										<Each of={each(developer.keys)} key={apiKey => apiKey.id}>
											{apiKey => (
												<DeveloperKeyCard
													apiKey={apiKey()}
													testId={`key-${apiKey().name}`}
													dialogs={dialogs}
													editable
													metaSlot={() => (
														<Text>
															{developer.teamById(apiKey().team_id)?.name ?? store.getTranslation('developer.keys.unknown_team')}
															{' · '}
															{apiKey().scopes.join(', ')}
														</Text>
													)}
													timestampsExtraSlot={
														apiKey().max_concurrent_requests
															? () => (
																	<Text>
																		{'· '}
																		{store.getTranslation('developer.keys.concurrency', {count: apiKey().max_concurrent_requests})}
																	</Text>
																)
															: undefined
													}
													hintsSlot={() => (
														<>
															<If when={keyStatus(apiKey()) === 'expired'}>
																<Text class='text-xs text-destructive' web={{element: 'p'}}>
																	{store.getTranslation('developer.keys.expired_hint')}
																</Text>
															</If>
															<If when={apiKey().admin_disabled}>
																<Text class='text-xs text-destructive' web={{element: 'p'}}>
																	{store.getTranslation('developer.keys.admin_disabled_hint')}
																</Text>
															</If>
															<If when={keyStatus(apiKey()) === 'revoked'}>
																<Text class='text-xs text-destructive' web={{element: 'p'}}>
																	{store.getTranslation('developer.keys.revoked_hint', {
																		date: formatDateTime(apiKey().revoked_at ?? ''),
																	})}
																</Text>
															</If>
														</>
													)}
													actionsSlot={() => (
														<>
															<View class='flex items-center gap-2 pr-2'>
																<ShadSwitch
																	modelValue={apiKey().is_enabled && !apiKey().admin_disabled}
																	disabled={apiKey().admin_disabled}
																	accessibilityLabel={store.getTranslation(
																		apiKey().admin_disabled ? 'developer.keys.admin_disabled' : 'developer.keys.enabled'
																	)}
																	onUpdateModelValue={($event: any) => {
																		toggleEnabled(apiKey(), $event === true);
																	}}
																/>
																<Text
																	class={cx(
																		'shrink min-w-auto',
																		apiKey().admin_disabled ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'
																	)}
																>
																	{store.getTranslation(
																		apiKey().admin_disabled ? 'developer.keys.admin_disabled' : 'developer.keys.enabled'
																	)}
																</Text>
															</View>
															<If when={keyStatus(apiKey()) === 'active' && apiKey().scopes.includes('inference:write')}>
																<ShadButton asChild variant='outline' size='sm'>
																	<NuxtLink to={`/developer/playground?key=${apiKey().id}`}>
																		<FlaskConical class='h-3.5 w-3.5' />
																		<Text>{store.getTranslation('developer.keys.try')}</Text>
																	</NuxtLink>
																</ShadButton>
															</If>
															<ShadButton
																variant='outline'
																size='sm'
																onClick={() => {
																	renameTarget.value = apiKey();
																	renameValue.value = apiKey().name;
																}}
															>
																<Pencil class='h-3.5 w-3.5' />
																<Text class='shrink min-w-auto'>{store.getTranslation('developer.keys.rename')}</Text>
															</ShadButton>
														</>
													)}
												/>
											)}
										</Each>
									</View>
								}
							>
								<View class='flex flex-col items-center gap-2 rounded-lg border border-dashed border-border bg-card py-16 text-center'>
									<KeyRound class='h-8 w-8 text-muted-foreground opacity-60' />
									<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
										{store.getTranslation('developer.keys.empty_title')}
									</Text>
									<Text class='shrink max-w-sm text-sm text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation(developer.teams.length ? 'developer.keys.empty' : 'developer.create.no_teams')}
									</Text>
									<If when={developer.teams.length}>
										<ShadButton
											class='mt-2'
											onClick={() => {
												dialogs.createOpen = true;
											}}
										>
											<Text class='shrink min-w-auto'>{store.getTranslation('developer.keys.create')}</Text>
										</ShadButton>
									</If>
								</View>
							</If>
						}
					>
						<View class='flex flex-col items-center gap-3 rounded-lg border border-border bg-card py-12 text-center'>
							<AlertTriangle class='h-8 w-8 text-destructive' />
							<Text class='shrink font-medium text-foreground' web={{element: 'p'}}>
								{store.getTranslation('developer.errors.load')}
							</Text>
							<Text class='shrink max-w-md text-sm text-muted-foreground' web={{element: 'p'}}>
								{developer.error}
							</Text>
							<ShadButton variant='outline' onClick={reload}>
								<Text class='shrink min-w-auto'>{store.getTranslation('common.refresh')}</Text>
							</ShadButton>
						</View>
					</If>
				}
			>
				<View class='block space-y-3'>
					<Each of={each(3)} key={n => n}>
						{n => <ShadSkeleton class='h-24 w-full' />}
					</Each>
				</View>
			</If>
			<If when={developer.managedTeams.length}>
				<DeveloperTeamKeys />
			</If>
			<DeveloperKeyDialogs dialogs={dialogs} />
			<ShadDialog
				open={!!renameTarget.value}
				onUpdateOpen={() => {
					renameTarget.value = null;
				}}
			>
				<ShadDialogContent class='sm:max-w-[420px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('developer.keys.rename')}</Text>
						</ShadDialogTitle>
					</ShadDialogHeader>
					<View class='block space-y-1.5 py-2'>
						<ShadLabel for='rename-key'>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.create.name')}</Text>
						</ShadLabel>
						<ShadInput
							id='rename-key'
							modelValue={renameValue.value}
							onUpdateModelValue={($value: any) => {
								renameValue.value = $value;
							}}
							maxlength='100'
							onKeydown={onKeys('enter', rename)}
						/>
					</View>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								renameTarget.value = null;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton disabled={!renameValue.value.trim()} onClick={rename}>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</View>
	);
}
