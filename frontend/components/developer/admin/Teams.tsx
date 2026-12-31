import {View, Text, Scroll} from 'nsh';
import {each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {WideScroll, HtmlTable, HtmlCaption, HtmlThead, HtmlTr, HtmlTh, HtmlTbody, HtmlTd} from '../../../ui/html';
import ConfigFileBadge from '../../settings/ConfigFileBadge';
import DeveloperAdminTeamLimitsDialog from './TeamLimitsDialog';
import DeveloperAdminReasonDialog from './ReasonDialog';
import {ShadSkeleton, ShadSwitch, ShadButton} from '../../../ui';
import {ADMIN_DEVELOPER_ACCESS_EDIT, ADMIN_DEVELOPER_LIMITS_EDIT} from '../../../../legacy/types/generated/permissions';
import {Eye, SlidersHorizontal} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useGatewayAdminStore} from '../../../stores/gatewayAdminStore';
import {errorMessage} from '../../../utils/format';
import type {AdminTeam} from '../../../../legacy/types/gatewayAdmin';
import {ref, computed, onMounted} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function DeveloperAdminTeams(props: ComponentProps) {
	const store = useMainStore();
	const admin = useGatewayAdminStore();

	const teams = ref<AdminTeam[]>([]);
	const loading = ref(false);
	const limitsTarget = ref<AdminTeam | null>(null);
	const accessTarget = ref<{team: AdminTeam; enabled: boolean} | null>(null);
	const acting = ref(false);

	const canEditLimits = computed(() => store.hasPermission(ADMIN_DEVELOPER_LIMITS_EDIT));
	const canEditAccess = computed(() => store.hasPermission(ADMIN_DEVELOPER_ACCESS_EDIT));

	function replaceTeam(updated: AdminTeam) {
		teams.value = teams.value.map(team => (team.id === updated.id ? updated : team));
	}

	function askAccess(team: AdminTeam, enabled: boolean) {
		accessTarget.value = {team, enabled};
	}

	async function confirmAccess(reason: string) {
		if (!accessTarget.value) return;
		acting.value = true;
		try {
			replaceTeam(await admin.setTeamAccess(accessTarget.value.team.id, accessTarget.value.enabled, reason));
			store.toast(store.getTranslation('developer.admin.teams.access_saved'), {type: 'success'});
			accessTarget.value = null;
		} catch (e: any) {
			store.toast(store.getTranslation('developer.admin.teams.access_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			acting.value = false;
		}
	}

	onMounted(async () => {
		loading.value = true;
		try {
			teams.value = (await admin.listTeams()).items;
		} catch (e: any) {
			store.toast(store.getTranslation('developer.admin.teams.load_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			loading.value = false;
		}
	});

	return (
		<View class='shrink min-w-auto block space-y-4'>
			<If
				when={loading.value}
				else={
					<If
						when={!teams.value.length}
						else={
							<WideScroll class='rounded-lg border border-border bg-card' contentClass='block'>
								<HtmlTable class='w-full min-w-[760px] text-sm'>
									<HtmlCaption class={cx('sr-only')}>
										<Text>{store.getTranslation('developer.admin.keys.team')}</Text>
									</HtmlCaption>
									<HtmlThead>
										<HtmlTr class='border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground'>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.keys.team')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.teams.keys')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.teams.limits')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.teams.access')}</Text>
											</HtmlTh>
											<HtmlTh class='font-bold px-4 py-3 text-right font-medium' scope='col'>
												<Text>{store.getTranslation('developer.admin.actions')}</Text>
											</HtmlTh>
										</HtmlTr>
									</HtmlThead>
									<HtmlTbody>
										<Each of={each(teams.value)} key={team => team.id}>
											{team => (
												<HtmlTr class='border-b border-border/60 last:border-b-0' testID='gateway-team-row' data-name={team().name}>
													<HtmlTd class='px-4 py-3 text-foreground'>
														<View class='flex flex-wrap items-center gap-2'>
															<Text class='shrink min-w-auto'>{team().name}</Text>
															<If when={team().managed_by_config_file}>
																<ConfigFileBadge />
															</If>
														</View>
													</HtmlTd>
													<HtmlTd class='px-4 py-3 text-muted-foreground'>
														<Text>
															{store.getTranslation('developer.admin.teams.key_counts', {
																active: team().active_key_count,
																total: team().key_count,
															})}
														</Text>
													</HtmlTd>
													<HtmlTd class='px-4 py-3 text-muted-foreground'>
														<Text>
															{store.getTranslation('developer.admin.teams.limit_summary', {
																rules: team().rules.length,
																cap: team().max_concurrent_requests ?? '–',
															})}
														</Text>
													</HtmlTd>
													<HtmlTd class='px-4 py-3'>
														<View class='flex items-center gap-2'>
															<ShadSwitch
																modelValue={team().gateway_enabled}
																disabled={!canEditAccess.value || team().managed_by_config_file}
																accessibilityLabel={`${store.getTranslation('developer.admin.teams.access')} ${team().name}`}
																onUpdateModelValue={($event: any) => {
																	askAccess(team(), $event);
																}}
															/>
															<Text
																class={cx(
																	'shrink min-w-auto text-xs',
																	team().gateway_enabled ? 'text-muted-foreground' : 'text-destructive'
																)}
															>
																{store.getTranslation(
																	team().gateway_enabled ? 'developer.admin.teams.access_on' : 'developer.admin.teams.access_off'
																)}
															</Text>
														</View>
													</HtmlTd>
													<HtmlTd class='px-4 py-3 text-right'>
														<Text>
															<ShadButton
																variant='outline'
																size='sm'
																disabled={!canEditLimits.value}
																onClick={() => {
																	limitsTarget.value = team();
																}}
															>
																<If when={team().managed_by_config_file} else={<SlidersHorizontal class='h-3.5 w-3.5' />}>
																	<Eye class='h-3.5 w-3.5' />
																</If>
																<Text class='shrink min-w-auto'>
																	{store.getTranslation(
																		team().managed_by_config_file ? 'gateway_models.view' : 'developer.admin.teams.edit_limits'
																	)}
																</Text>
															</ShadButton>
														</Text>
													</HtmlTd>
												</HtmlTr>
											)}
										</Each>
									</HtmlTbody>
								</HtmlTable>
							</WideScroll>
						}
					>
						<Text class='rounded-lg border border-dashed border-border bg-card py-12 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
							{store.getTranslation('developer.admin.teams.empty')}
						</Text>
					</If>
				}
			>
				<View class='block space-y-2'>
					<Each of={each(4)} key={n => n}>
						{n => <ShadSkeleton class='h-14 w-full' />}
					</Each>
				</View>
			</If>
			<DeveloperAdminTeamLimitsDialog
				open={!!limitsTarget.value}
				team={limitsTarget.value}
				onUpdateOpen={() => {
					limitsTarget.value = null;
				}}
				onSaved={replaceTeam}
			/>
			<DeveloperAdminReasonDialog
				open={!!accessTarget.value}
				title={store.getTranslation(accessTarget.value?.enabled ? 'developer.admin.teams.enable_title' : 'developer.admin.teams.disable_title', {
					name: accessTarget.value?.team.name ?? '',
				})}
				description={store.getTranslation(accessTarget.value?.enabled ? 'developer.admin.teams.enable_description' : 'developer.admin.teams.disable_description')}
				confirmLabel={store.getTranslation(accessTarget.value?.enabled ? 'developer.admin.teams.enable' : 'developer.admin.teams.disable')}
				destructive={!accessTarget.value?.enabled}
				busy={acting.value}
				onUpdateOpen={() => {
					accessTarget.value = null;
				}}
				onConfirm={confirmAccess}
			/>
		</View>
	);
}
