import {DragHandle} from '../../../components/settings/SortableList';
import {View, Text} from 'nsh';
import {unref, each, onKeys, Dynamic} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {DisabledArea, HtmlLabel, HtmlButton, HtmlInput} from '../../../ui/html';
import SettingsPage from '../../../components/settings/SettingsPage';
import ConfigFileNotice from '../../../components/settings/ConfigFileNotice';
import SettingsSortableList from '../../../components/settings/SortableList';
import SettingsDefaultModelPicker from '../../../components/settings/DefaultModelPicker';
import DeveloperGatewayDeleteDialog from '../../../components/developer/gateway/DeleteDialog';
import {ShadButton, ShadSwitch, ShadLabel, ShadInput} from '../../../ui';
import {ArrowDown, ArrowLeft, ArrowUp, GripVertical, Info, Loader2, Split, Trash2, X} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {ADMIN_DEVELOPER_MODELS_EDIT} from '../../../../legacy/types/generated/permissions';
import type {AdminGatewayModelResponse} from '../../../../legacy/types/generated/AdminGatewayModelResponse';
import type {ModelListAdmin} from '../../../../legacy/types/generated/ModelListAdmin';
import type {SaveGatewayModelRequest} from '../../../../legacy/types/generated/SaveGatewayModelRequest';
import {useRoute, useRouter} from '../../../lib/nuxt';
import {computed, ref, reactive, onMounted} from '../../../lib/vue';
import {saveGatewayModel, gatewayModelError, getGatewayModel} from '../../../composables/api/gatewayModels';
import {useSettingsForm} from '../../../composables/useSettingsForm';
import {adminModelsPath} from '../../../composables/api/models';
import type {ComponentProps} from '../../../lib/vue';

interface TargetRow {
	uid: string;
	model_id: string;
	display_name: string;
	public_id: string;
	model_type: string | null;
	weight: number;
	/** Shares the load with the target above instead of being its fallback. */
	share: boolean;
}

export const meta: any = {
	titleKey: 'developer.nav.gateway_models',
	titleFallback: 'Gateway Model',
	key: route => route.fullPath,
};

export default function PagesDeveloperGatewayModelsId(props: ComponentProps) {
	const MAX_TARGETS = 16;

	const store = useMainStore();
	const route = useRoute();
	const router = useRouter();
	const t = (key: string, args?: Record<string, string | number>) => store.getTranslation(`gateway_models.${key}`, args);

	const id = route.params.id as string;
	const isNew = id === 'new';
	const loading = ref(!isNew);
	const notFound = ref(false);
	const loadFailed = ref(false);
	const deleteOpen = ref(false);
	const saved = ref<AdminGatewayModelResponse | null>(null);
	const canEdit = computed(() => store.hasPermission(ADMIN_DEVELOPER_MODELS_EDIT) && !saved.value?.managed_by_config_file);
	const aliasDraft = ref('');
	/** The model just picked in the add picker, until it is added as a target. */
	const picking = ref<string | null>(null);

	const form = reactive({
		name: '',
		enabled: true,
		retries: 0,
		timeout_seconds: '' as number | string,
		aliases: [] as string[],
		targets: [] as TargetRow[],
	});

	const shadowed = computed(() => {
		const names = new Set([form.name, ...form.aliases].map(name => name.toLowerCase()));
		return (saved.value?.shadows ?? []).filter(name => names.has(name.toLowerCase()));
	});

	function tierOf(index: number): number {
		return form.targets.slice(1, index + 1).filter(target => !target.share).length;
	}

	function sharesLoad(index: number): boolean {
		return form.targets.some((other, at) => at !== index && tierOf(at) === tierOf(index));
	}

	function addAlias() {
		const alias = aliasDraft.value.trim();
		aliasDraft.value = '';
		if (alias && !form.aliases.some(other => other.toLowerCase() === alias.toLowerCase())) form.aliases.push(alias);
	}

	const coolingDown = computed(() => new Set(saved.value?.targets.filter(target => target.cooling_down).map(target => target.model_id) ?? []));

	function addTarget(model: unknown) {
		const picked = model as ModelListAdmin | null;
		if (!picked) return;
		picking.value = null;
		if (form.targets.some(target => target.model_id === picked.id)) return;
		form.targets.push({
			uid: crypto.randomUUID(),
			model_id: picked.id,
			display_name: picked.display_name,
			public_id: picked.provider?.name ? `${picked.provider.name} · ${picked.model_id}` : picked.model_id,
			model_type: null,
			weight: 1,
			share: false,
		});
	}

	function move(index: number, step: number) {
		const [target] = form.targets.splice(index, 1);
		if (target) form.targets.splice(index + step, 0, target);
	}

	function applySaved(model: AdminGatewayModelResponse) {
		saved.value = model;
		form.name = model.name;
		form.enabled = model.enabled;
		form.retries = model.retries;
		form.timeout_seconds = model.first_chunk_timeout_ms === null ? '' : model.first_chunk_timeout_ms / 1000;
		form.aliases = [...model.aliases];
		form.targets = model.targets.map((target, index) => ({
			uid: target.model_id,
			model_id: target.model_id,
			display_name: target.display_name,
			public_id: target.public_model_id,
			model_type: target.model_type,
			weight: target.weight,
			share: index > 0 && target.priority === model.targets[index - 1]?.priority,
		}));
	}

	function buildRequest(): SaveGatewayModelRequest {
		const seconds = form.timeout_seconds === '' ? null : Number(form.timeout_seconds);
		return {
			name: form.name.trim(),
			enabled: form.enabled,
			retries: Number(form.retries) || 0,
			first_chunk_timeout_ms: seconds === null ? null : Math.round(seconds * 1000),
			aliases: [...form.aliases],
			targets: form.targets.map((target, index) => ({
				model_id: target.model_id,
				priority: tierOf(index),
				weight: sharesLoad(index) ? Number(target.weight) || 1 : 1,
			})),
		};
	}

	async function save() {
		try {
			const model = await saveGatewayModel(isNew ? null : id, buildRequest());
			if (isNew) {
				settingsForm.markSaved();
				await router.replace(`/developer/gateway-models/${model.id}`);
				return;
			}
			applySaved(model);
		} catch (e: any) {
			throw new Error(gatewayModelError(e));
		}
	}

	const settingsForm = useSettingsForm({
		value: () => form,
		restore: value => Object.assign(form, value),
		savedKey: 'gateway_models.saved',
		errorKey: 'gateway_models.error.save',
		canEdit: () => canEdit.value,
		validate: () => {
			if (!form.name.trim()) return 'gateway_models.error.invalid_name';
			if (form.targets.length === 0) return 'gateway_models.error.target_count';
			return null;
		},
		save,
	});

	onMounted(async () => {
		if (isNew) return;
		try {
			applySaved(await getGatewayModel(id));
			settingsForm.markSaved();
		} catch (e: any) {
			notFound.value = e?.statusCode === 404;
			loadFailed.value = !notFound.value;
		} finally {
			loading.value = false;
		}
	});

	return (
		<SettingsPage
			class='!p-0'
			title={isNew ? t('new_title') : form.name || t('title')}
			description={t('editor_description')}
			form={unref(settingsForm)}
			leadingSlot={() => (
				<ShadButton
					class='shrink-0'
					variant='ghost'
					size='icon'
					testID='gateway-model-back'
					accessibilityLabel={t('back')}
					onClick={() => {
						router.push('/developer/gateway-models');
					}}
				>
					<ArrowLeft class='h-4 w-4' />
				</ShadButton>
			)}
			actionsSlot={
				!loading.value && !notFound.value && !loadFailed.value
					? () => (
							<>
								<HtmlLabel class='flex items-center gap-2 text-sm' accessibilityHint={t('enabled_hint')}>
									<Text class='shrink min-w-auto font-medium text-foreground'>{t('enabled')}</Text>
									<ShadSwitch
										modelValue={form.enabled}
										onUpdateModelValue={($value: any) => {
											form.enabled = $value;
										}}
										disabled={!canEdit.value || unref(settingsForm).saving}
										testID='gateway-model-enabled-switch'
									/>
								</HtmlLabel>
								<If when={!isNew && canEdit.value}>
									<ShadButton
										variant='outline'
										testID='gateway-model-editor-delete'
										onClick={() => {
											deleteOpen.value = true;
										}}
									>
										<Trash2 class='h-4 w-4' />
										<Text class='shrink min-w-auto'>{t('delete')}</Text>
									</ShadButton>
								</If>
							</>
						)
					: undefined
			}
		>
			<If
				when={loading.value}
				else={
					<If
						when={notFound.value || loadFailed.value}
						else={
							<DisabledArea disabled={!canEdit.value}>
								<View class='block max-w-3xl space-y-8' disabled={!canEdit.value || unref(settingsForm).saving}>
									<If when={saved.value?.managed_by_config_file}>
										<ConfigFileNotice hint='gateway_model' testID='gateway-model-config-file' />
									</If>
									<View class='block space-y-4' web={{element: 'section'}}>
										<View class='block space-y-1.5'>
											<ShadLabel for='gateway-model-name'>
												<Text class='shrink min-w-auto'>{t('name')}</Text>
											</ShadLabel>
											<ShadInput
												class='font-mono'
												id='gateway-model-name'
												modelValue={form.name}
												onUpdateModelValue={($value: any) => {
													form.name = $value;
												}}
												spellcheck='false'
												autocomplete='off'
												testID='gateway-model-name'
												placeholder={t('name_placeholder')}
											/>
											<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
												{t('name_hint')}
											</Text>
										</View>
										<View class='block space-y-1.5'>
											<ShadLabel for='gateway-model-alias'>
												<Text class='shrink min-w-auto'>{t('aliases')}</Text>
											</ShadLabel>
											<View class='flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring'>
												<Each of={each(form.aliases)} key={(alias, index) => alias}>
													{(alias, index) => (
														<View
															class='shrink min-w-auto inline-flex items-center gap-1 rounded bg-muted py-0.5 pl-1.5 pr-0.5 font-mono text-xs'
															testID='gateway-model-alias-chip'
														>
															<Text class='shrink min-w-auto'>{alias()}</Text>
															<If when={canEdit.value}>
																<HtmlButton
																	class='shrink inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
																	type='button'
																	accessibilityLabel={t('alias_remove', {alias: alias()})}
																	onClick={() => {
																		form.aliases.splice(index(), 1);
																	}}
																>
																	<X class='h-3 w-3' accessibilityElementsHidden />
																</HtmlButton>
															</If>
														</View>
													)}
												</Each>
												<HtmlInput
													class='h-6 min-w-32 flex-1 bg-transparent font-mono text-sm outline-none'
													id='gateway-model-alias'
													modelValue={aliasDraft.value}
													onUpdateModelValue={($value: any) => {
														aliasDraft.value = $value;
													}}
													spellcheck='false'
													autocomplete='off'
													testID='gateway-model-alias-input'
													placeholder={canEdit.value ? t('alias_placeholder') : undefined}
													onKeydown={onKeys('enter.prevent', addAlias)}
													onBlur={addAlias}
												/>
											</View>
											<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
												{t('aliases_hint')}
											</Text>
										</View>
										<If when={shadowed.value.length}>
											<View
												class='flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground'
												testID='gateway-model-shadows'
											>
												<Info class='mt-0.5 h-4 w-4 shrink-0' />
												<Text class='shrink min-w-auto'>{t('shadows', {names: shadowed.value.join(', ')})}</Text>
											</View>
										</If>
									</View>
									<View class='block space-y-3' web={{element: 'section'}}>
										<View class='block'>
											<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
												{t('targets')}
											</Text>
											<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
												{t('targets_hint')}
											</Text>
										</View>
										<If when={form.targets.length === 0}>
											<Text
												class='rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground'
												testID='gateway-model-targets-empty'
												web={{element: 'p'}}
											>
												{t('targets_empty')}
											</Text>
										</If>
										<SettingsSortableList items={form.targets} itemKey={target => target.uid} disabled={!canEdit.value}>
											{(slot: any) => (
												<>
													<If when={slot.index > 0}>
														<View class='-mt-1 mb-1 flex justify-center'>
															<HtmlButton
																class={cx(
																	'border-border shrink min-w-auto inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-colors',
																	slot.item.share
																		? 'border-primary bg-primary/10 text-foreground'
																		: 'border-border text-muted-foreground hover:text-foreground'
																)}
																type='button'
																testID={`gateway-model-share-${slot.index}`}
																onClick={() => {
																	slot.item.share = !slot.item.share;
																}}
																accessibilityState={{pressed: slot.item.share}}
															>
																<Dynamic class='h-3 w-3' is={slot.item.share ? Split : ArrowDown} />
																<Text class='shrink min-w-auto'>{t(slot.item.share ? 'share_on' : 'share_off')}</Text>
															</HtmlButton>
														</View>
													</If>
													<View
														class='flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3'
														testID='gateway-model-target'
													>
														<DragHandle
															class={cx('shrink min-w-auto block drag-handle cursor-grab touch-none text-muted-foreground')}
															accessibilityHint={t('drag')}
														>
															<Text>
																<GripVertical class='h-4 w-4' />
															</Text>
														</DragHandle>
														<View class='flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary'>
															<Text class='shrink min-w-auto'>{tierOf(slot.index) + 1}</Text>
														</View>
														<View class='block min-w-0 flex-1 basis-40'>
															<Text class='truncate text-sm font-medium text-foreground' web={{element: 'p'}}>
																{slot.item.display_name}
															</Text>
															<Text class='truncate font-mono text-xs text-muted-foreground' web={{element: 'p'}}>
																{slot.item.public_id}
															</Text>
														</View>
														<If when={coolingDown.value.has(slot.item.model_id)}>
															<Text
																class='shrink min-w-auto rounded-md border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-xs text-destructive'
																accessibilityHint={t('cooling_down_hint')}
																testID='gateway-model-cooling-down'
															>
																{t('cooling_down')}
															</Text>
														</If>
														<If when={slot.item.model_type}>
															<Text class='shrink min-w-auto rounded-md border border-border px-1.5 py-0.5 text-xs text-muted-foreground'>
																{store.getTranslation(`developer.model_type.${slot.item.model_type}`)}
															</Text>
														</If>
														<If when={sharesLoad(slot.index)}>
															<View class='shrink min-w-auto flex items-center gap-1.5'>
																<ShadLabel class='text-xs text-muted-foreground' for={`gateway-model-weight-${slot.index}`}>
																	<Text class='shrink min-w-auto'>{t('weight')}</Text>
																</ShadLabel>
																<ShadInput
																	class='h-8 w-20'
																	id={`gateway-model-weight-${slot.index}`}
																	modelValue={slot.item.weight}
																	onUpdateModelValue={($value: any) => {
																		slot.item.weight = $value === '' ? '' : Number($value);
																	}}
																	type='number'
																	min='1'
																	max='1000'
																	testID={`gateway-model-weight-${slot.index}`}
																/>
															</View>
														</If>
														<ShadButton
															class='h-7 w-7'
															variant='ghost'
															size='icon'
															type='button'
															disabled={slot.index === 0}
															accessibilityLabel={t('move_up')}
															onClick={() => {
																move(slot.index, -1);
															}}
														>
															<ArrowUp class='h-3.5 w-3.5' />
														</ShadButton>
														<ShadButton
															class='h-7 w-7'
															variant='ghost'
															size='icon'
															type='button'
															disabled={slot.index === form.targets.length - 1}
															accessibilityLabel={t('move_down')}
															onClick={() => {
																move(slot.index, 1);
															}}
														>
															<ArrowDown class='h-3.5 w-3.5' />
														</ShadButton>
														<ShadButton
															class='h-7 w-7'
															variant='ghost'
															size='icon'
															type='button'
															accessibilityLabel={t('target_remove')}
															testID='gateway-model-target-remove'
															onClick={() => {
																form.targets.splice(slot.index, 1);
															}}
														>
															<Trash2 class='h-3.5 w-3.5' />
														</ShadButton>
													</View>
												</>
											)}
										</SettingsSortableList>
										<If when={canEdit.value && form.targets.length < MAX_TARGETS}>
											<View class='block' testID='gateway-model-target-add'>
												<SettingsDefaultModelPicker
													modelValue={picking.value}
													endpoint={adminModelsPath}
													selectedModelEndpoint={adminModelsPath}
													valueMode='uuid'
													placeholder={t('target_add')}
													onUpdateModelValue={value => (picking.value = value)}
													onSelected={addTarget}
												/>
											</View>
										</If>
									</View>
									<View class='block space-y-4' web={{element: 'section'}}>
										<View class='block'>
											<Text class='text-base font-semibold text-foreground' role='header' accessibilityLevel={3}>
												{t('reliability')}
											</Text>
											<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
												{t('reliability_hint')}
											</Text>
										</View>
										<View class='grid gap-4 sm:grid-cols-2'>
											<View class='shrink block space-y-1.5'>
												<ShadLabel for='gateway-model-retries'>
													<Text class='shrink min-w-auto'>{t('retries')}</Text>
												</ShadLabel>
												<ShadInput
													id='gateway-model-retries'
													modelValue={form.retries}
													onUpdateModelValue={($value: any) => {
														form.retries = $value === '' ? '' : Number($value);
													}}
													type='number'
													min='0'
													max='5'
													testID='gateway-model-retries'
												/>
											</View>
											<View class='shrink block space-y-1.5'>
												<ShadLabel for='gateway-model-timeout'>
													<Text class='shrink min-w-auto'>{t('timeout')}</Text>
												</ShadLabel>
												<ShadInput
													id='gateway-model-timeout'
													modelValue={form.timeout_seconds}
													onUpdateModelValue={($value: any) => {
														form.timeout_seconds = $value;
													}}
													type='number'
													min='1'
													max='600'
													placeholder={t('timeout_none')}
													testID='gateway-model-timeout'
												/>
											</View>
										</View>
									</View>
								</View>
							</DisabledArea>
						}
					>
						<Text class='py-12 text-center text-muted-foreground' web={{element: 'p'}}>
							{notFound.value ? t('not_found') : t('load_error')}
						</Text>
					</If>
				}
			>
				<View class='flex items-center justify-center py-12 text-muted-foreground'>
					<Loader2 class='h-6 w-6 animate-spin' />
				</View>
			</If>
			<DeveloperGatewayDeleteDialog
				model={deleteOpen.value ? saved.value : null}
				onClose={() => {
					deleteOpen.value = false;
				}}
				onDeleted={() => {
					router.push('/developer/gateway-models');
				}}
			/>
		</SettingsPage>
	);
}
