import {View, Text} from 'nsh';
import {attributes} from '../../../lib/page-parts';
import {each} from '../../../lib/vue';
import {HtmlImg, HtmlInput} from '../../../ui/html';
import ConfigFileBadge from '../ConfigFileBadge';
import SettingsListSkeleton from '../ListSkeleton';
import {
	ShadInput,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadSwitch,
	ShadDropdownMenu,
	ShadDropdownMenuTrigger,
	ShadButton,
	ShadDropdownMenuContent,
	ShadDropdownMenuItem,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadDialogFooter,
} from '../../../ui';
import {Eye, MoreHorizontal, Pencil, Search, TextCursorInput, Wand2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {ADMIN_PRESETS_EDIT} from '../../../../legacy/types/generated/permissions';
import type {AdminPresetResponse, AdminUpdatePresetRequest, PresetScope, PresetTeam} from '../../../../legacy/types/presets';
import {useRouter, useNuxtApp} from '../../../lib/nuxt';
import {ref, computed, onMounted} from '../../../lib/vue';
import {presetScopeLabel, PRESET_KEY_PREFIX, isValidPresetSlug} from '../../../../legacy/utils/presets';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsPresetsAdminList(props: ComponentProps) {
	const SCOPES: PresetScope[] = ['personal', 'team', 'installation'];

	const store = useMainStore();
	const router = useRouter();
	const {$customFetch} = useNuxtApp();

	const t = (key: string) => store.getTranslation(`presets.admin.${key}`);

	const presets = ref<AdminPresetResponse[]>([]);
	const loading = ref(true);
	const search = ref('');
	const scope = ref<'all' | PresetScope>('all');
	const teamId = ref('all');
	const renaming = ref<AdminPresetResponse | null>(null);
	const newSlug = ref('');

	const canEdit = computed(() => store.hasPermission(ADMIN_PRESETS_EDIT));

	const teams = computed<PresetTeam[]>(() => {
		const byId = new Map<string, PresetTeam>();
		for (const preset of presets.value) if (preset.team) byId.set(preset.team.id, preset.team);
		return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
	});

	const filtered = computed(() => {
		const query = search.value.trim().toLowerCase();
		return presets.value.filter(
			preset =>
				(scope.value === 'all' || preset.scope === scope.value) &&
				(teamId.value === 'all' || preset.team?.id === teamId.value) &&
				(!query || preset.name.toLowerCase().includes(query) || preset.key.includes(query))
		);
	});

	function ownerLabel(preset: AdminPresetResponse): string {
		if (preset.scope === 'personal' && preset.owner) return preset.owner.username;
		return presetScopeLabel(preset, store.getTranslation);
	}

	async function load() {
		loading.value = true;
		try {
			presets.value = await $customFetch<AdminPresetResponse[]>('/api/v1/admin/presets', {params: {mode: 'standard'}});
		} catch (e: any) {
			store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			loading.value = false;
		}
	}

	async function save(preset: AdminPresetResponse, body: AdminUpdatePresetRequest): Promise<boolean> {
		try {
			const updated = await $customFetch<AdminPresetResponse>(`/api/v1/admin/presets/${preset.id}`, {method: 'PATCH', body});
			presets.value = presets.value.map(row => (row.id === updated.id ? updated : row));
			store.toast(t('saved'), {type: 'success'});
			return true;
		} catch (e: any) {
			store.toast(store.getTranslation('presets.settings.save_error'), {type: 'error', description: errorMessage(e, '')});
			return false;
		}
	}

	function openRename(preset: AdminPresetResponse) {
		renaming.value = preset;
		newSlug.value = preset.slug;
	}

	async function rename() {
		const preset = renaming.value;
		if (preset && (await save(preset, {slug: newSlug.value.trim()}))) renaming.value = null;
	}

	onMounted(load);

	return (
		<View class='shrink min-w-auto block'>
			<Text class='mb-4 text-sm text-muted-foreground' web={{element: 'p'}}>
				{t('description')}
			</Text>
			<View class='mb-4 flex flex-wrap items-center gap-3'>
				<View class='block relative min-w-[220px] flex-1'>
					<Search class='absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground' />
					<ShadInput
						class='pl-10'
						modelValue={search.value}
						onUpdateModelValue={($value: any) => {
							search.value = $value;
						}}
						placeholder={t('search')}
						testID='admin-presets-search'
					/>
				</View>
				<ShadSelect
					modelValue={scope.value}
					onUpdateModelValue={($value: any) => {
						scope.value = $value;
					}}
				>
					<ShadSelectTrigger class='w-[170px]' testID='admin-presets-scope'>
						<ShadSelectValue />
					</ShadSelectTrigger>
					<ShadSelectContent>
						<ShadSelectItem value='all'>
							<Text>{t('all_scopes')}</Text>
						</ShadSelectItem>
						<Each of={each(SCOPES)} key={option => option}>
							{option => (
								<ShadSelectItem value={option()}>
									<Text>{store.getTranslation(`presets.scope.${option()}`)}</Text>
								</ShadSelectItem>
							)}
						</Each>
					</ShadSelectContent>
				</ShadSelect>
				<If when={teams.value.length > 0}>
					<ShadSelect
						modelValue={teamId.value}
						onUpdateModelValue={($value: any) => {
							teamId.value = $value;
						}}
					>
						<ShadSelectTrigger class='w-[200px]' testID='admin-presets-team'>
							<ShadSelectValue />
						</ShadSelectTrigger>
						<ShadSelectContent>
							<ShadSelectItem value='all'>
								<Text>{t('all_teams')}</Text>
							</ShadSelectItem>
							<Each of={each(teams.value)} key={team => team.id}>
								{team => (
									<ShadSelectItem value={team().id}>
										<Text>{team().name}</Text>
									</ShadSelectItem>
								)}
							</Each>
						</ShadSelectContent>
					</ShadSelect>
				</If>
			</View>
			<If
				when={loading.value}
				else={
					<If
						when={filtered.value.length === 0}
						else={
							<View class='block rounded-lg border border-border bg-card'>
								<Each of={each(filtered.value)} key={preset => preset.id}>
									{preset => (
										<View
											class='border-b border-border last:border-b-0 flex items-center gap-4 px-4 py-3'
											testID='admin-preset-row'
											{...attributes({'data-preset-key': preset().key})}
										>
											<View class='flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-primary/10'>
												<If when={preset().icon} else={<Wand2 class='h-4 w-4 text-primary' />}>
													<HtmlImg class='shrink h-full w-full object-cover' src={preset().icon} alt='' />
												</If>
											</View>
											<View class='block min-w-0 flex-1'>
												<View class='flex flex-wrap items-center gap-2'>
													<Text class='shrink min-w-auto font-medium text-foreground'>{preset().name}</Text>
													<Text class='shrink min-w-auto rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary'>{ownerLabel(preset())}</Text>
													<If when={preset().managed_by_config_file}>
														<ConfigFileBadge />
													</If>
												</View>
												<Text class='truncate font-mono text-xs text-muted-foreground' web={{element: 'p'}}>
													{preset().key}
													<If when={preset().base_model_name}>
														{' · '}
														{preset().base_model_name}
													</If>
												</Text>
											</View>
											<If when={canEdit.value}>
												<ShadSwitch
													testID='admin-preset-enabled'
													modelValue={preset().is_enabled}
													disabled={preset().managed_by_config_file}
													accessibilityLabel={store.getTranslation('presets.settings.enabled')}
													onUpdateModelValue={value => save(preset(), {is_enabled: Boolean(value)})}
												/>
											</If>
											<If when={canEdit.value}>
												<ShadDropdownMenu>
													<ShadDropdownMenuTrigger asChild>
														<ShadButton
															class='h-8 w-8'
															variant='ghost'
															size='icon'
															testID='admin-preset-menu'
															accessibilityLabel={store.getTranslation('presets.settings.actions')}
														>
															<MoreHorizontal class='h-4 w-4' />
														</ShadButton>
													</ShadDropdownMenuTrigger>
													<ShadDropdownMenuContent class='border-border bg-popover' align='end'>
														<If when={preset().scope !== 'personal'}>
															<ShadDropdownMenuItem
																class='text-popover-foreground focus:bg-accent'
																onClick={() => {
																	router.push(`/settings/presets/${preset().id}`);
																}}
															>
																<If when={preset().managed_by_config_file} else={<Pencil class='mr-2 h-4 w-4' />}>
																	<Eye class='mr-2 h-4 w-4' />
																</If>
																<Text class='shrink min-w-auto'>
																	{store.getTranslation(
																		preset().managed_by_config_file ? 'presets.settings.view' : 'presets.settings.edit'
																	)}
																</Text>
															</ShadDropdownMenuItem>
														</If>
														<If when={!preset().managed_by_config_file}>
															<ShadDropdownMenuItem
																class='text-popover-foreground focus:bg-accent'
																testID='admin-preset-rename'
																onClick={() => {
																	openRename(preset());
																}}
															>
																<TextCursorInput class='mr-2 h-4 w-4' />
																<Text class='shrink min-w-auto'>{t('rename')}</Text>
															</ShadDropdownMenuItem>
														</If>
													</ShadDropdownMenuContent>
												</ShadDropdownMenu>
											</If>
										</View>
									)}
								</Each>
							</View>
						}
					>
						<Text class='py-12 text-center text-sm text-muted-foreground'>{t('empty')}</Text>
					</If>
				}
			>
				<SettingsListSkeleton divided />
			</If>
			<ShadDialog open={!!renaming.value} onUpdateOpen={open => !open && (renaming.value = null)}>
				<ShadDialogContent class='sm:max-w-[480px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{t('rename')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{t('rename_description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<View class='flex items-center rounded-md border border-input bg-background focus-within:ring-1 focus-within:ring-ring'>
						<Text class='shrink min-w-auto pl-3 font-mono text-xs text-muted-foreground'>{PRESET_KEY_PREFIX}</Text>
						<HtmlInput
							class='h-9 min-w-0 flex-1 bg-transparent pr-3 font-mono text-xs outline-none'
							modelValue={newSlug.value}
							onUpdateModelValue={($value: any) => {
								newSlug.value = $value;
							}}
							testID='admin-preset-slug'
							maxlength='64'
							spellcheck='false'
							autocomplete='off'
						/>
					</View>
					<If when={newSlug.value && !isValidPresetSlug(newSlug.value)}>
						<Text class='text-xs text-destructive' web={{element: 'p'}}>
							{store.getTranslation('presets.editor.slug_invalid')}
						</Text>
					</If>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								renaming.value = null;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton
							testID='admin-preset-rename-save'
							disabled={!isValidPresetSlug(newSlug.value) || newSlug.value === renaming.value?.slug}
							onClick={rename}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</View>
	);
}
