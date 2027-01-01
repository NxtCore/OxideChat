import {Text, View} from 'nsh';
import {each, ref} from '../../../lib/vue';
import {navigator} from '../../../lib/browser';
import {ShadButton, ShadLabel, ShadSwitch} from '../../../ui';
import {Copy, Download, Loader2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {exportConfigFile} from '../../../composables/api/app';
import {downloadFile} from '../../../utils/developer';
import {errorMessage} from '../../../utils/format';
import Problems from './Problems';
import type {ConfigFileExport} from '../../../../legacy/types/generated/ConfigFileExport';

const FILE_NAME = 'oxidechat.yaml';

/** Writes the current settings as a configuration file without secrets. */
export default function SettingsConfigFileExportCard(props: {hasFile: boolean}) {
	const store = useMainStore();
	const t = (key: string, params?: Record<string, string>) => store.getTranslation(`settings.config_file.${key}`, params);
	const onlyNew = ref(false);
	const exporting = ref(false);
	const exported = ref<ConfigFileExport | null>(null);

	async function run() {
		exporting.value = true;
		try {
			exported.value = await exportConfigFile(onlyNew.value);
		} catch (e: any) {
			store.toast(t('export_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			exporting.value = false;
		}
	}

	async function copy() {
		await navigator.clipboard.writeText(exported.value?.content ?? '');
		store.toast(store.getTranslation('common.copied'), {type: 'success'});
	}

	return (
		<View class='space-y-4 rounded-lg border border-border bg-card p-4'>
			<View class='space-y-1'>
				<Text class='text-sm font-medium text-foreground' web={{element: 'h2'}}>
					{t('export_title')}
				</Text>
				<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
					{t('export_hint')}
				</Text>
			</View>
			<If when={props.hasFile}>
				<View class='flex items-center gap-2'>
					<ShadSwitch
						id='config-file-only-new'
						modelValue={onlyNew.value}
						onUpdateModelValue={($value: any) => {
							onlyNew.value = $value;
							exported.value = null;
						}}
						testID='config-file-only-new'
					/>
					<ShadLabel for='config-file-only-new'>
						<Text class='shrink min-w-auto'>{t('only_new')}</Text>
					</ShadLabel>
				</View>
			</If>
			<ShadButton class='self-start' disabled={exporting.value} onClick={run} testID='config-file-export'>
				<If when={exporting.value}>
					<Loader2 class='h-4 w-4 animate-spin' />
				</If>
				<Text class='shrink min-w-auto'>{t('export')}</Text>
			</ShadButton>
			<If when={exported.value}>
				<View class='space-y-4' testID='config-file-exported'>
					<If when={exported.value?.problems.length}>
						<View class='space-y-2'>
							<Text class='text-sm font-medium text-foreground' web={{element: 'h3'}}>
								{t('export_problems')}
							</Text>
							<Problems problems={exported.value?.problems ?? []} testID='config-file-export-problems' />
						</View>
					</If>
					<View class='max-h-96 overflow-auto rounded-md bg-muted/40 p-3'>
						<Text class='whitespace-pre font-mono text-xs text-foreground' testID='config-file-yaml' web={{element: 'pre'}}>
							{exported.value?.content}
						</Text>
					</View>
					<View class='flex flex-wrap items-center gap-2'>
						<ShadButton
							variant='outline'
							onClick={() => downloadFile(FILE_NAME, exported.value?.content ?? '', 'application/yaml')}
							testID='config-file-download'
						>
							<Download class='h-4 w-4' />
							<Text class='shrink min-w-auto'>{t('download')}</Text>
						</ShadButton>
						<ShadButton variant='outline' onClick={copy} testID='config-file-copy'>
							<Copy class='h-4 w-4' />
							<Text class='shrink min-w-auto'>{store.getTranslation('common.copy')}</Text>
						</ShadButton>
					</View>
					<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
						{t('review_hint')}
					</Text>
					<If when={exported.value?.variables.length}>
						<View class='space-y-2' testID='config-file-variables'>
							<Text class='text-sm font-medium text-foreground' web={{element: 'h3'}}>
								{t('variables_title')}
							</Text>
							<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
								{t('variables_hint')}
							</Text>
							<Text class='break-words font-mono text-xs text-foreground' web={{element: 'code'}}>
								{exported.value?.variables.join(', ')}
							</Text>
						</View>
					</If>
					<If when={exported.value?.left_out.length}>
						<View class='space-y-2' testID='config-file-left-out'>
							<Text class='text-sm font-medium text-foreground' web={{element: 'h3'}}>
								{t('left_out_title')}
							</Text>
							<Each of={each(exported.value?.left_out ?? [])} key={left => left.reason}>
								{left => (
									<View class='space-y-0.5'>
										<Text class='text-sm text-foreground' web={{element: 'p'}}>
											{t(`left_out.${left().reason}`)}
										</Text>
										<If when={left().names.length}>
											<Text class='break-words text-sm text-muted-foreground' web={{element: 'p'}}>
												{left().names.join(', ')}
											</Text>
										</If>
									</View>
								)}
							</Each>
						</View>
					</If>
				</View>
			</If>
		</View>
	);
}
