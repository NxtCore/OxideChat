import {Text, View} from 'nsh';
import {ref} from '../../../lib/vue';
import {dom} from '../../../lib/dom';
import {HtmlInput} from '../../../ui/html';
import {ShadButton, ShadLabel, ShadTextarea} from '../../../ui';
import {CheckCircle2, Loader2, Upload} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {checkConfigFile} from '../../../composables/api/app';
import {errorMessage} from '../../../utils/format';
import Problems from './Problems';
import type {ConfigFileProblem} from '../../../../legacy/types/generated/ConfigFileProblem';

/** The largest file the server checks. */
const MAX_BYTES = 1024 * 1024;

/** Checks a configuration file that someone pastes or chooses, before a server uses it. */
export default function SettingsConfigFileCheckCard() {
	const store = useMainStore();
	const t = (key: string, params?: Record<string, string>) => store.getTranslation(`settings.config_file.${key}`, params);
	const content = ref('');
	const checking = ref(false);
	const problems = ref<ConfigFileProblem[] | null>(null);
	const fileInput = ref<HTMLInputElement | null>(null);

	function edit(value: string) {
		content.value = value;
		problems.value = null;
	}

	async function choose(event: Event) {
		const target = event.target as HTMLInputElement;
		const file = target.files?.[0];
		if (!file) return;
		const isTooLarge = file.size > MAX_BYTES;
		const text = isTooLarge ? '' : await file.text();
		target.value = '';
		if (isTooLarge) {
			store.toast(t('too_large'), {type: 'error'});
			return;
		}
		edit(text);
		await check();
	}

	async function check() {
		if (new Blob([content.value]).size > MAX_BYTES) {
			store.toast(t('too_large'), {type: 'error'});
			return;
		}
		checking.value = true;
		try {
			problems.value = (await checkConfigFile({content: content.value})).problems;
		} catch (e: any) {
			store.toast(t('check_error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			checking.value = false;
		}
	}

	return (
		<View class='space-y-4 rounded-lg border border-border bg-card p-4'>
			<View class='space-y-1'>
				<Text class='text-sm font-medium text-foreground' web={{element: 'h2'}}>
					{t('check_title')}
				</Text>
				<Text class='text-sm text-muted-foreground' web={{element: 'p'}}>
					{t('check_hint')}
				</Text>
			</View>
			<View class='space-y-2'>
				<ShadLabel for='config-file-content'>
					<Text class='shrink min-w-auto'>{t('content')}</Text>
				</ShadLabel>
				<ShadTextarea
					id='config-file-content'
					class='max-h-96 min-h-48 font-mono text-xs'
					modelValue={content.value}
					onUpdateModelValue={($value: any) => edit(String($value))}
					spellcheck='false'
					placeholder='version: 1'
					testID='config-file-content'
				/>
			</View>
			<View class='flex flex-wrap items-center gap-2'>
				<ShadButton disabled={checking.value || !content.value.trim()} onClick={check} testID='config-file-check'>
					<If when={checking.value}>
						<Loader2 class='h-4 w-4 animate-spin' />
					</If>
					<Text class='shrink min-w-auto'>{t('check')}</Text>
				</ShadButton>
				<ShadButton variant='outline' disabled={checking.value} onClick={() => fileInput.value?.click()} testID='config-file-choose'>
					<Upload class='h-4 w-4' />
					<Text class='shrink min-w-auto'>{t('choose')}</Text>
				</ShadButton>
				<HtmlInput
					class='shrink min-w-auto hidden'
					ref={(el: any) => {
						fileInput.value = dom(el);
					}}
					type='file'
					accept='.yaml,.yml,.json'
					accessibilityLabel={t('choose')}
					testID='config-file-input'
					onChange={choose}
				/>
			</View>
			<If when={problems.value?.length === 0}>
				<View class='flex items-center gap-2' role='status' testID='config-file-valid'>
					<CheckCircle2 class='h-4 w-4 text-success' />
					<Text class='shrink text-sm text-foreground'>{t('valid')}</Text>
				</View>
			</If>
			<If when={problems.value?.length}>
				<Problems problems={problems.value ?? []} testID='config-file-check-problems' />
			</If>
		</View>
	);
}
