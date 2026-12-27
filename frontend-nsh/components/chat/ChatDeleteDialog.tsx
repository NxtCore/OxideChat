import {Text} from 'nsh';
import {useModel} from '../../lib/vue';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadDialogFooter, ShadButton} from '../../ui';
import type {Chat} from '../../../frontend/types/chat';
import {useChatStore} from '../../stores/chatStore';
import {useMainStore} from '../../stores';
import type {ComponentProps} from '../../lib/vue';

export default function ChatDeleteDialog(
	props: {
		chat: Chat;
	} & ComponentProps
) {
	const open = useModel<boolean>(props, 'open', {default: false});

	const chatStore = useChatStore();
	const store = useMainStore();

	async function executeDelete() {
		if (!(await chatStore.deleteChat(props.chat.id))) {
			store.toast(store.getTranslation('chat.errors.delete_failed'), {type: 'error'});
		}
		open.value = false;
	}

	return (
		<ShadDialog
			open={open.value}
			onUpdateOpen={($value: any) => {
				open.value = $value;
			}}
		>
			<ShadDialogContent class='sm:max-w-md'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation('chat.context_menu.delete')}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation('chat.context_menu.delete_confirm')}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<ShadDialogFooter>
					<ShadButton
						variant='outline'
						onClick={() => {
							open.value = false;
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
					</ShadButton>
					<ShadButton variant='destructive' testID='chat-delete-confirm' onClick={executeDelete}>
						<Text class='shrink min-w-auto'>{store.getTranslation('chat.context_menu.delete')}</Text>
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
