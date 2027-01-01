import {cx} from '../../lib/utils';
import {attributes} from '../../lib/page-parts';
import {View, Text} from 'nsh';
import {each} from '../../lib/vue';
import {HtmlLabel, HtmlButton} from '../../ui/html';
import SettingsPage from '../../components/settings/SettingsPage';
import SettingsListSkeleton from '../../components/settings/ListSkeleton';
import SettingsConfigFileBadge from '../../components/settings/ConfigFileBadge';
import {
	ShadInput,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadSwitch,
	ShadBadge,
	ShadButton,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadTextarea,
	ShadDialogFooter,
} from '../../ui';
import {computed, onMounted, ref, watch} from '../../lib/vue';
import {Search} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {ADMIN_I18N_EDIT} from '../../../legacy/types/generated/permissions';
import type {Translation} from '../../../legacy/types/generated/Translation';
import type {TranslationsResponse} from '../../../legacy/types/generated/TranslationsResponse';
import {saveTranslation, adminTranslations} from '../../composables/api/app';
import {errorMessage} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export const meta: any = {titleKey: 'settings.tabs.translations', titleFallback: 'Translations'};

export default function PagesSettingsTranslations(props: ComponentProps) {
	const PAGE_SIZE = 100;

	const store = useMainStore();
	const canEdit = computed(() => store.hasPermission(ADMIN_I18N_EDIT));

	const rows = ref<Translation[]>([]);
	const loading = ref(true);
	const search = ref('');
	const language = ref(store.base?.language ?? 'en');
	const editedOnly = ref(false);
	const limit = ref(PAGE_SIZE);

	const editorOpen = ref(false);
	const editing = ref<Translation | null>(null);
	const editorValue = ref('');
	const saving = ref(false);

	const filtered = computed(() => {
		const query = search.value.trim().toLowerCase();
		return rows.value.filter(row => {
			if (row.language !== language.value) return false;
			if (editedOnly.value && !row.is_override) return false;
			return !query || row.key_path.toLowerCase().includes(query) || row.value.toLowerCase().includes(query);
		});
	});

	const visible = computed(() => filtered.value.slice(0, limit.value));

	watch([search, language, editedOnly], () => {
		limit.value = PAGE_SIZE;
	});

	function openEditor(row: Translation) {
		editing.value = row;
		editorValue.value = row.value;
		editorOpen.value = true;
	}

	function updateLoadedText(row: Translation) {
		const parts = row.key_path.split('.');
		const last = parts.pop();
		let current = store.i18n[row.language];
		for (const part of parts) current = current?.[part];
		if (current && last) current[last] = row.value;
	}

	async function save() {
		const row = editing.value;
		if (!row) return;
		saving.value = true;
		try {
			await saveTranslation({language: row.language, key_path: row.key_path, value: editorValue.value, is_override: true});
			row.value = editorValue.value;
			row.is_override = true;
			updateLoadedText(row);
			editorOpen.value = false;
			store.toast(store.getTranslation('settings.translations.saved'), {type: 'success'});
		} catch (e: any) {
			store.toast(store.getTranslation('settings.translations.save_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			saving.value = false;
		}
	}

	onMounted(async () => {
		try {
			rows.value = (await adminTranslations<TranslationsResponse>()).translations;
		} catch (e: any) {
			store.toast(store.getTranslation('settings.translations.load_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			loading.value = false;
		}
	});

	return (
		<SettingsPage title={store.getTranslation('settings.translations.title')} description={store.getTranslation('settings.translations.description')}>
			<View class='mb-4 flex flex-wrap items-center gap-3'>
				<View class='block relative min-w-[220px] flex-1'>
					<Search class='absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground' />
					<ShadInput
						class='pl-10'
						modelValue={search.value}
						onUpdateModelValue={($value: any) => {
							search.value = $value;
						}}
						placeholder={store.getTranslation('settings.translations.search')}
						testID='translations-search'
					/>
				</View>
				<ShadSelect
					modelValue={language.value}
					onUpdateModelValue={($value: any) => {
						language.value = $value;
					}}
				>
					<ShadSelectTrigger class='w-[140px]' testID='translations-language'>
						<ShadSelectValue />
					</ShadSelectTrigger>
					<ShadSelectContent>
						<ShadSelectItem value='en'>
							<Text>{store.getTranslation('settings.appearance.language_en')}</Text>
						</ShadSelectItem>
						<ShadSelectItem value='de'>
							<Text>{store.getTranslation('settings.appearance.language_de')}</Text>
						</ShadSelectItem>
					</ShadSelectContent>
				</ShadSelect>
				<HtmlLabel class='shrink min-w-auto flex items-center gap-2 text-sm text-muted-foreground'>
					<ShadSwitch
						modelValue={editedOnly.value}
						onUpdateModelValue={($value: any) => {
							editedOnly.value = $value;
						}}
						testID='translations-edited-only'
					/>
					<Text class='shrink min-w-auto'>{store.getTranslation('settings.translations.overrides_only')}</Text>
				</HtmlLabel>
			</View>
			<If
				when={loading.value}
				else={
					<If
						when={filtered.value.length === 0}
						else={
							<View class='block rounded-lg border border-border bg-card'>
								<Each of={each(visible.value)} key={row => row.id}>
									{row => (
										<HtmlButton
											class='border-b border-border last:border-b-0 block w-full px-4 py-3 text-left transition-colors hover:bg-accent/50 disabled:cursor-default disabled:hover:bg-transparent'
											type='button'
											disabled={!canEdit.value || row().managed_by_config_file}
											testID={`translation-${row().key_path}`}
											onClick={() => {
												openEditor(row());
											}}
										>
											<View class='flex items-center gap-2'>
												<Text class='shrink font-mono truncate text-xs text-muted-foreground' {...attributes({'data-allow-key': ''})}>
													{row().key_path}
												</Text>
												<If when={row().is_override}>
													<ShadBadge class='shrink-0 text-xs' variant='secondary'>
														<Text class='shrink min-w-auto'>{store.getTranslation('settings.translations.edited')}</Text>
													</ShadBadge>
												</If>
												<If when={row().managed_by_config_file}>
													<SettingsConfigFileBadge />
												</If>
											</View>
											<Text class='mt-1 text-sm text-foreground' {...attributes({'data-allow-key': ''})} web={{element: 'p'}}>
												{row().value}
											</Text>
										</HtmlButton>
									)}
								</Each>
							</View>
						}
					>
						<Text class='py-12 text-center text-sm text-muted-foreground'>{store.getTranslation('settings.translations.empty')}</Text>
					</If>
				}
			>
				<SettingsListSkeleton divided icon={false} rows={8} />
			</If>
			<If when={filtered.value.length > visible.value.length}>
				<View class='mt-4 flex justify-center'>
					<ShadButton
						variant='outline'
						size='sm'
						testID='translations-show-more'
						onClick={() => {
							limit.value += PAGE_SIZE;
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('settings.translations.show_more')}</Text>
					</ShadButton>
				</View>
			</If>
			<ShadDialog
				open={editorOpen.value}
				onUpdateOpen={($value: any) => {
					editorOpen.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-[560px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('settings.translations.edit')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription class={cx('break-all')} data-allow-key=''>
							<Text>{editing.value?.key_path}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<View class='block space-y-2 py-2'>
						<ShadTextarea
							modelValue={editorValue.value}
							onUpdateModelValue={($value: any) => {
								editorValue.value = $value;
							}}
							rows='4'
							testID='translation-value'
						/>
						<Text class='text-xs text-muted-foreground' {...attributes({'data-allow-key': ''})} web={{element: 'p'}}>
							{store.getTranslation('settings.translations.placeholders_hint')}
						</Text>
					</View>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								editorOpen.value = false;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton disabled={saving.value || editorValue.value.trim() === ''} testID='translation-save' onClick={save}>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</SettingsPage>
	);
}
