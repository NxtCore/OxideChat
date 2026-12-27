import {View, Text} from 'nsh';
import {useEmit} from '../../../lib/vue';
import {
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadLabel,
	ShadTextarea,
	ShadDialogFooter,
	ShadButton,
} from '../../../ui';
import {Loader2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {ref, watch} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function DeveloperAdminReasonDialog(
	props: {open: boolean; title: string; description: string; confirmLabel: string; destructive?: boolean; busy?: boolean} & ComponentProps
) {
	const emit = useEmit(props);

	const store = useMainStore();
	const reason = ref('');

	watch(
		() => props.open,
		value => {
			if (value) reason.value = '';
		}
	);

	return (
		<ShadDialog
			open={props.open}
			onUpdateOpen={($event: any) => {
				emit('update:open', $event);
			}}
		>
			<ShadDialogContent class='sm:max-w-[480px]'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{props.title}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{props.description}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<View class='block space-y-1.5 py-2'>
					<ShadLabel>
						<Text class='shrink min-w-auto'>{store.getTranslation('developer.admin.reason')}</Text>
					</ShadLabel>
					<ShadTextarea
						modelValue={reason.value}
						onUpdateModelValue={($value: any) => {
							reason.value = $value;
						}}
						rows='3'
						maxlength='500'
						placeholder={store.getTranslation('developer.admin.reason_placeholder')}
					/>
				</View>
				<ShadDialogFooter>
					<ShadButton
						variant='outline'
						onClick={() => {
							emit('update:open', false);
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
					</ShadButton>
					<ShadButton
						variant={props.destructive ? 'destructive' : 'default'}
						disabled={props.busy}
						onClick={() => {
							emit('confirm', reason.value.trim());
						}}
					>
						<If when={props.busy}>
							<Loader2 class='h-4 w-4 animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{props.confirmLabel}</Text>
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
