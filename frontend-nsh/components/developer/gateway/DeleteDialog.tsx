import {Text} from 'nsh';
import {useEmit} from '../../../lib/vue';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadDialogFooter, ShadButton} from '../../../ui';
import {Loader2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {AdminGatewayModelResponse} from '../../../../frontend/types/generated/AdminGatewayModelResponse';
import {ref} from '../../../lib/vue';
import {deleteGatewayModel} from '../../../composables/api/gatewayModels';
import {errorMessage} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function DeveloperGatewayDeleteDialog(props: {model: AdminGatewayModelResponse | null} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const deleting = ref(false);

	async function confirm() {
		if (!props.model) return;
		deleting.value = true;
		try {
			await deleteGatewayModel(props.model.id);
			store.toast(store.getTranslation('gateway_models.deleted'), {type: 'success'});
			emit('deleted');
			emit('close');
		} catch (e: any) {
			store.toast(store.getTranslation('gateway_models.error.delete'), {type: 'error', description: errorMessage(e, '')});
		} finally {
			deleting.value = false;
		}
	}

	return (
		<ShadDialog open={!!props.model} onUpdateOpen={open => !open && !deleting.value && emit('close')}>
			<ShadDialogContent>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation('gateway_models.delete_title', {name: props.model?.name ?? ''})}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation('gateway_models.delete_description')}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<ShadDialogFooter>
					<ShadButton
						variant='outline'
						disabled={deleting.value}
						onClick={() => {
							emit('close');
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
					</ShadButton>
					<ShadButton variant='destructive' testID='gateway-model-delete-confirm' disabled={deleting.value} onClick={confirm}>
						<If when={deleting.value}>
							<Loader2 class='h-4 w-4 animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{store.getTranslation('gateway_models.delete')}</Text>
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
