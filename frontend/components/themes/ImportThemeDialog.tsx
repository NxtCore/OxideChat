import {View, Text} from 'nsh';
import {useEmit, onKeys} from '../../lib/vue';
import {HtmlA} from '../../ui/html';
import {ref} from '../../lib/vue';
import {useThemeStore} from '../../stores/theme';
import {useMainStore} from '../../stores';
import {
	ShadDialog as Dialog,
	ShadDialogContent as DialogContent,
	ShadDialogHeader as DialogHeader,
	ShadDialogTitle as DialogTitle,
	ShadDialogDescription as DialogDescription,
	ShadDialogFooter as DialogFooter,
} from '../../ui';
import {ShadButton as Button} from '../../ui';
import {ShadInput as Input} from '../../ui';
import {ShadLabel as Label} from '../../ui';
import {ExternalLink, Loader2} from '../../lib/icons';
import type {ComponentProps} from '../../lib/vue';

export default function ThemesImportThemeDialog(
	props: {
		open: boolean;
	} & ComponentProps
) {
	const emit = useEmit(props);

	const themeStore = useThemeStore();
	const mainStore = useMainStore();

	const themeUrl = ref('');
	const isLoading = ref(false);
	const error = ref('');

	async function handleImport() {
		if (!themeUrl.value.trim()) return;

		isLoading.value = true;
		error.value = '';

		try {
			if (!(await themeStore.importTheme(themeUrl.value.trim()))) return;
			mainStore.toast(mainStore.getTranslation('settings.theme_imported'), {type: 'success'});
			emit('update:open', false);
			themeUrl.value = '';
		} catch (e: any) {
			error.value = e.message || mainStore.getTranslation('error_messages.theme_import_failed');
			mainStore.toast(error.value, {type: 'error'});
		} finally {
			isLoading.value = false;
		}
	}

	return (
		<Dialog
			open={props.open}
			onUpdateOpen={($event: any) => {
				emit('update:open', $event);
			}}
		>
			<DialogContent class='sm:max-w-md'>
				<DialogHeader>
					<DialogTitle>
						<Text>{mainStore.getTranslation('settings.import_theme')}</Text>
					</DialogTitle>
					<DialogDescription>
						<Text>{mainStore.getTranslation('settings.import_theme_description')}</Text>
						<HtmlA
							class='inline-flex items-center gap-1 text-primary hover:underline ml-1'
							href='https://tweakcn.com'
							target='_blank'
							rel='noopener noreferrer'
						>
							<Text class='shrink min-w-auto'>tweakcn.com</Text>
							<ExternalLink class='w-3 h-3' />
						</HtmlA>
					</DialogDescription>
				</DialogHeader>
				<View class='block space-y-4 py-4'>
					<View class='block space-y-2'>
						<Label for='theme-url'>
							<Text>{mainStore.getTranslation('settings.theme_url')}</Text>
						</Label>
						<Input
							id='theme-url'
							modelValue={themeUrl.value}
							onUpdateModelValue={($value: any) => {
								themeUrl.value = $value;
							}}
							placeholder='https://tweakcn.com/themes/themeId'
							disabled={isLoading.value}
							onKeyup={onKeys('enter', handleImport)}
						/>
					</View>
					<If when={error.value}>
						<Text class='text-sm text-destructive' web={{element: 'p'}}>
							{error.value}
						</Text>
					</If>
				</View>
				<DialogFooter>
					<Button
						variant='outline'
						onClick={() => {
							emit('update:open', false);
						}}
						disabled={isLoading.value}
					>
						<Text>{mainStore.getTranslation('common.cancel')}</Text>
					</Button>
					<Button onClick={handleImport} disabled={isLoading.value || !themeUrl.value.trim()}>
						<If when={isLoading.value}>
							<Loader2 class='w-4 h-4 mr-2 animate-spin' />
						</If>
						<Text>{mainStore.getTranslation('settings.import')}</Text>
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
