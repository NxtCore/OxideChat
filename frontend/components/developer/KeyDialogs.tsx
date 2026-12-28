import {Text} from 'nsh';
import DeveloperCreateKeyDialog from './CreateKeyDialog';
import DeveloperRotateKeyDialog from './RotateKeyDialog';
import DeveloperKeyLimitsDialog from './KeyLimitsDialog';
import DeveloperKeyBudgetDialog from './KeyBudgetDialog';
import DeveloperKeyRevealDialog from './KeyRevealDialog';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadDialogFooter, ShadButton} from '../../ui';
import {useMainStore} from '../../stores';
import type {DeveloperKeyDialogsState} from '../../composables/useDeveloperKeyDialogs';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperKeyDialogs(
	props: {
		dialogs: DeveloperKeyDialogsState;
		serviceAccount?: boolean;
	} & ComponentProps
) {
	const store = useMainStore();

	return (
		<>
			<DeveloperCreateKeyDialog
				open={props.dialogs.createOpen}
				onUpdateOpen={($value: any) => {
					props.dialogs.createOpen = $value;
				}}
				serviceAccount={props.serviceAccount}
				onCreated={props.dialogs.onCreated}
			/>
			<DeveloperRotateKeyDialog
				open={!!props.dialogs.rotateTarget}
				apiKey={props.dialogs.rotateTarget}
				onUpdateOpen={() => {
					props.dialogs.rotateTarget = null;
				}}
				onRotated={props.dialogs.onRotated}
			/>
			<DeveloperKeyLimitsDialog
				open={!!props.dialogs.limitsTarget}
				apiKey={props.dialogs.limitsTarget}
				onUpdateOpen={() => {
					props.dialogs.limitsTarget = null;
				}}
			/>
			<DeveloperKeyBudgetDialog
				open={!!props.dialogs.budgetTarget}
				apiKey={props.dialogs.budgetTarget}
				onUpdateOpen={() => {
					props.dialogs.budgetTarget = null;
				}}
			/>
			<DeveloperKeyRevealDialog
				open={props.dialogs.revealOpen}
				onUpdateOpen={($value: any) => {
					props.dialogs.revealOpen = $value;
				}}
				token={props.dialogs.revealToken}
				title={props.dialogs.revealTitle}
				previousExpiresAt={props.dialogs.revealPreviousExpiry}
			/>
			<ShadDialog
				open={!!props.dialogs.revokeTarget}
				onUpdateOpen={() => {
					props.dialogs.revokeTarget = null;
				}}
			>
				<ShadDialogContent class='sm:max-w-[440px]'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('developer.revoke.title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('developer.revoke.description', {name: props.dialogs.revokeTarget?.name ?? ''})}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								props.dialogs.revokeTarget = null;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton variant='destructive' onClick={props.dialogs.revoke}>
							<Text class='shrink min-w-auto'>{store.getTranslation('developer.keys.revoke')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
		</>
	);
}
