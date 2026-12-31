import {cx} from '../../../lib/utils';
import {View, Text} from 'nsh';
import {useEmit, each} from '../../../lib/vue';
import {HtmlForm, HtmlTable, HtmlCaption, HtmlThead, HtmlTr, HtmlTh, HtmlTbody, HtmlTd} from '../../../ui/html';
import ConfigFileBadge from '../../settings/ConfigFileBadge';
import SettingsDefaultModelPicker from '../../settings/DefaultModelPicker';
import {ShadInput, ShadButton} from '../../../ui';
import {Network, Plus, Trash2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {AliasTarget} from '../../../composables/api/gatewayModels';
import type {AdminGatewayModelResponse} from '../../../../legacy/types/generated/AdminGatewayModelResponse';
import type {GatewayAliasesResponse} from '../../../../legacy/types/generated/GatewayAliasesResponse';
import type {ModelAliasResponse} from '../../../../legacy/types/generated/ModelAliasResponse';
import {ref, computed} from '../../../lib/vue';
import {adminModelsPath} from '../../../composables/api/models';
import {setGatewayModelAlias, gatewayModelError} from '../../../composables/api/gatewayModels';
import type {ComponentProps} from '../../../lib/vue';

export default function DeveloperGatewayAliasesTab(props: {models: AdminGatewayModelResponse[]; modelAliases: ModelAliasResponse[]; canEdit: boolean} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const t = (key: string, args?: Record<string, string | number>) => store.getTranslation(`gateway_models.${key}`, args);

	const draft = ref('');
	const draftTarget = ref<AliasTarget | null>(null);
	const busy = ref(false);

	const pickerProps = computed(() => ({
		endpoint: adminModelsPath,
		selectedModelEndpoint: adminModelsPath,
		valueMode: 'uuid' as const,
		placeholder: t('alias_target_placeholder'),
		presets: props.models.filter(model => !model.managed_by_config_file).map(model => ({id: model.id, name: model.name})),
		presetsTitle: t('alias_section_gateway'),
		presetsIcon: Network,
		modelsTitle: t('alias_section_models'),
	}));

	const nameOf = (id: string) => props.models.find(model => model.id === id)?.name ?? '';

	const rows = computed(() =>
		[
			...props.models.flatMap(model =>
				model.aliases.map(alias => ({alias, gateway_model_id: model.id, model_id: null, label: model.name, managed: model.managed_by_config_file}))
			),
			...props.modelAliases.map(row => ({
				alias: row.alias,
				gateway_model_id: null,
				model_id: row.model_id,
				label: row.public_model_id,
				managed: row.managed_by_config_file,
			})),
		].sort((a, b) => a.alias.localeCompare(b.alias))
	);

	async function setAlias(alias: string, target: AliasTarget) {
		busy.value = true;
		try {
			const updated = await setGatewayModelAlias(alias, target);
			emit('update', updated);
			const name = target.gateway_model_id ? nameOf(target.gateway_model_id) : updated.model_aliases.find(row => row.alias === alias)?.public_model_id;
			store.toast(name ? t('alias_moved', {alias, name}) : t('alias_removed', {alias}), {type: 'success'});
			return true;
		} catch (e: any) {
			store.toast(t('error.save'), {type: 'error', description: gatewayModelError(e)});
			return false;
		} finally {
			busy.value = false;
		}
	}

	async function add() {
		const alias = draft.value.trim();
		if (rows.value.some(row => row.alias.toLowerCase() === alias.toLowerCase())) {
			store.toast(t('error.save'), {type: 'error', description: t('error.name_taken')});
			return;
		}
		if (draftTarget.value && (await setAlias(alias, draftTarget.value))) {
			draft.value = '';
			draftTarget.value = null;
		}
	}

	return (
		<View class='shrink min-w-auto block space-y-4'>
			<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
				{t('aliases_tab_hint')}
			</Text>
			<If when={props.canEdit}>
				<HtmlForm class='flex flex-col gap-2 sm:flex-row' testID='gateway-alias-add' onSubmit={add}>
					<ShadInput
						class='font-mono sm:flex-1'
						modelValue={draft.value}
						onUpdateModelValue={($value: any) => {
							draft.value = $value;
						}}
						disabled={busy.value}
						spellcheck='false'
						autocomplete='off'
						testID='gateway-alias-new'
						accessibilityLabel={t('alias_column')}
						placeholder={t('alias_new_placeholder')}
					/>
					<View class='shrink block sm:w-72' testID='gateway-alias-new-target'>
						<SettingsDefaultModelPicker
							{...pickerProps.value}
							disabled={busy.value}
							modelValue={draftTarget.value?.model_id ?? null}
							selectedLabel={draftTarget.value?.gateway_model_id ? nameOf(draftTarget.value.gateway_model_id) : undefined}
							onUpdateModelValue={id => (draftTarget.value = id ? {model_id: id} : null)}
							onPreset={id => (draftTarget.value = {gateway_model_id: id})}
						/>
					</View>
					<ShadButton type='submit' disabled={busy.value || !draft.value.trim() || !draftTarget.value} testID='gateway-alias-add-submit'>
						<Plus class='h-4 w-4' />
						<Text class='shrink min-w-auto'>{t('alias_add')}</Text>
					</ShadButton>
				</HtmlForm>
			</If>
			<If
				when={rows.value.length === 0}
				else={
					<View class='block overflow-hidden rounded-lg border border-border'>
						<HtmlTable class='w-full text-sm'>
							<HtmlCaption class={cx('sr-only')}>
								<Text>{t('tab_aliases')}</Text>
							</HtmlCaption>
							<HtmlThead class='border-b border-border bg-muted/40 text-left text-xs text-muted-foreground'>
								<HtmlTr>
									<HtmlTh class='font-bold px-3 py-2 font-medium' scope='col'>
										<Text>{t('alias_column')}</Text>
									</HtmlTh>
									<HtmlTh class='font-bold px-3 py-2 font-medium' scope='col'>
										<Text>{t('alias_target')}</Text>
									</HtmlTh>
									<If when={props.canEdit}>
										<HtmlTh class='font-bold w-10' scope='col'>
											<Text class={cx('sr-only')}>{store.getTranslation('common.actions')}</Text>
										</HtmlTh>
									</If>
								</HtmlTr>
							</HtmlThead>
							<HtmlTbody>
								<Each of={each(rows.value)} key={row => row.alias}>
									{row => (
										<HtmlTr class='border-b border-border/60 last:border-b-0' testID='gateway-alias-row' data-alias={row().alias}>
											<HtmlTd class='px-3 py-2 font-mono'>
												<Text>{row().alias}</Text>
											</HtmlTd>
											<HtmlTd class='px-3 py-2'>
												<If
													when={props.canEdit && !row().managed}
													else={
														<View class='flex flex-wrap items-center gap-2'>
															<Text class='shrink break-all font-mono'>{row().label}</Text>
															<If when={row().managed}>
																<ConfigFileBadge />
															</If>
														</View>
													}
												>
													<View class='block sm:w-72' testID='gateway-alias-target'>
														<SettingsDefaultModelPicker
															{...pickerProps.value}
															disabled={busy.value}
															modelValue={row().model_id}
															selectedLabel={row().gateway_model_id ? nameOf(row().gateway_model_id) : undefined}
															onUpdateModelValue={id => id && setAlias(row().alias, {model_id: id})}
															onPreset={id => setAlias(row().alias, {gateway_model_id: id})}
														/>
													</View>
												</If>
											</HtmlTd>
											<If when={props.canEdit}>
												<HtmlTd class='px-2 py-2'>
													<If when={!row().managed}>
														<Text>
															<ShadButton
																class='h-7 w-7'
																variant='ghost'
																size='icon'
																disabled={busy.value}
																accessibilityLabel={t('alias_remove', {alias: row().alias})}
																testID='gateway-alias-remove'
																onClick={() => {
																	setAlias(row().alias, {});
																}}
															>
																<Trash2 class='h-3.5 w-3.5' />
															</ShadButton>
														</Text>
													</If>
												</HtmlTd>
											</If>
										</HtmlTr>
									)}
								</Each>
							</HtmlTbody>
						</HtmlTable>
					</View>
				}
			>
				<Text
					class='rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground'
					testID='gateway-aliases-empty'
					web={{element: 'p'}}
				>
					{t('aliases_empty')}
				</Text>
			</If>
		</View>
	);
}
