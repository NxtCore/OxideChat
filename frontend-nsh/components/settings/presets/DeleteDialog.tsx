import {Text} from 'nsh';
import {useEmit} from '../../../lib/vue';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadDialogFooter, ShadButton} from '../../../ui';
import {Loader2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {usePresetStore} from '../../../stores/presetStore';
import type {PresetResponse} from '../../../../frontend/types/presets';
import {ref} from '../../../lib/vue';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsPresetsDeleteDialog(props: {preset: PresetResponse | null} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const presetStore = usePresetStore();
	const deleting = ref(false);

	async function confirm() {
		if (!props.preset) return;
		deleting.value = true;
		try {
			await presetStore.deletePreset(props.preset.id);
			store.toast(store.getTranslation('presets.delete.done'), {type: 'success'});
			emit('deleted');
			emit('close');
		} catch (e: any) {
			store.toast(store.getTranslation('presets.delete.error'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			deleting.value = false;
		}
	}

	return (
		<ShadDialog open={!!props.preset} onUpdateOpen={open => !open && emit('close')}>
			<ShadDialogContent>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation('presets.delete.title', {name: props.preset?.name ?? ''})}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation('presets.delete.description')}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<ShadDialogFooter>
					<ShadButton
						variant='outline'
						onClick={() => {
							emit('close');
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('presets.delete.cancel')}</Text>
					</ShadButton>
					<ShadButton variant='destructive' testID='preset-delete-confirm' disabled={deleting.value} onClick={confirm}>
						<If when={deleting.value}>
							<Loader2 class='h-4 w-4 animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{store.getTranslation('presets.delete.confirm')}</Text>
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
